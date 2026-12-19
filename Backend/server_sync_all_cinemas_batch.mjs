import 'dotenv/config';
import mongoose from 'mongoose';
import axios from 'axios';
import fs from 'fs';
import { movieSync, showSync, todayShowSync, priceDataSyncCinemaWise } from './src/controller/admin/CinemaWiseDataSync.js';
import Cinema from './src/models/Cinema.js';
import Movie from './src/models/Movies.js';
import Price from './src/models/Price.js';
import SyncHistory from './src/models/SyncHistory.js';
import VistaLog from './src/models/VistaLog.js';
import Logs from './src/models/Logs.js';
import { smtpTransporter } from './src/config/Email.config.js';
import cacheHelper from './src/utils/cacheHelper.js';
import cacheKeys from './src/utils/cacheKeys.js';

const ALERT_STATE_FILE = '/tmp/connplex_sync_alerts.json';
const MAX_LOCK_AGE_MS = 20 * 60 * 1000;
const ALERT_REPEAT_MS = 2 * 60 * 60 * 1000; // Re-alert at most every 2h while still down

function loadAlertState() {
  try {
    if (fs.existsSync(ALERT_STATE_FILE)) {
      return JSON.parse(fs.readFileSync(ALERT_STATE_FILE, 'utf8'));
    }
  } catch {}
  return {};
}

function saveAlertState(state) {
  try {
    fs.writeFileSync(ALERT_STATE_FILE, JSON.stringify(state, null, 2));
  } catch (err) {
    console.warn('Could not save alert state:', err.message);
  }
}

async function sendSyncAlert(subject, bodyText, cinemaIds = []) {
  console.warn(`[ALERT] ${subject} | ${bodyText.replace(/\n/g, ' ; ')}`);
  try {
    await Logs.create({
      title: `[AUTO-SYNC ALERT] ${subject}: ${cinemaIds.join(', ') || 'system'}`,
      lastSync: Date.now(),
    });
  } catch (err) {
    console.warn('Alert Mongo log warning:', err.message);
  }

  const recipients = (process.env.SYNC_ALERT_EMAIL || '').split(',').map(s => s.trim()).filter(Boolean);
  if (!recipients.length || !process.env.SMTP_HOST) return;
  try {
    await smtpTransporter.sendMail({
      from: process.env.EMAIL_FROM || process.env.FROM_MAIL || process.env.SMTP_USER,
      to: recipients.join(', '),
      subject: `[Connplex Sync] ${subject}`,
      text: bodyText,
    });
    console.log(`[ALERT] Email sent to ${recipients.join(', ')}`);
  } catch (mailErr) {
    console.warn('[ALERT] Email send failed:', mailErr.message);
  }
}

async function createVistaLog(initTransId, userId, moduleName, type, vistaRequest, vistaResponse, status, cinemaId, cinemaDetails) {
  try {
    await VistaLog.create({
      initTransId,
      userId,
      moduleName,
      type,
      vistaRequest,
      vistaResponse,
      status,
      cinemaId,
      cinemaDetails,
    });
  } catch (err) {
    console.warn(`  [${cinemaId}] VistaLog write warning: ${err.message}`);
  }
}

const VISTA_URL = (process.env.VISTA_URL || 'http://14.194.50.141').trim().replace(/\/+$/, '');
const MONGO_URL = (process.env.MONGO_URL || 'mongodb://connplex:connple222023@13.234.166.228:27017/connplex?authSource=admin').trim();
const LOCK_FILE = '/tmp/connplex_sync.lock';

// Max routine cinemas to trigger DatabaseSync for in a single 15-min cron run
const MAX_DBSYNC_PER_RUN = 12;
// Minimum interval before a healthy cinema is eligible for routine DatabaseSync (2 hours)
const DBSYNC_INTERVAL_MS = 2 * 60 * 60 * 1000;
// Concurrency for live GetSeatLayout health probe (gentle on Vista Central)
const SEAT_PROBE_CONCURRENCY = 4;
const SEAT_PROBE_TIMEOUT_MS = 6000;

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

function getDistinctCandidateUrls(cinema) {
  const seen = new Set();
  const urls = [];
  for (const raw of [cinema.cinemaWebServiceUrl, cinema.cinemaWebServiceUrl2, cinema.cinemaWebServiceUrl3]) {
    const u = (raw || '').trim();
    if (!u) continue;
    const key = u.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      urls.push(u);
    }
  }
  return urls;
}

async function isUrlReachable(url, timeoutMs = 4500) {
  if (!url) return false;
  try {
    const res = await axios.get(url.trim(), {
      timeout: timeoutMs,
      validateStatus: (status) => status < 500,
    });
    return res.status < 500;
  } catch {
    return false;
  }
}

async function probeSeatLayoutOnce(cid, sessionId, timeoutMs = SEAT_PROBE_TIMEOUT_MS) {
  if (!sessionId) return { ok: true, skipped: true, reason: 'NO_OPEN_SHOW' };
  const url = `${VISTA_URL}/api.asmx/GetSeatLayout?strCinemaId=${cid}&strTransId=&strSessId=${sessionId}`;
  try {
    const res = await axios.get(url, { timeout: timeoutMs });
    const data = res?.data;
    const statusOk = data?.Status == 1 || data?.Status == '1';
    const hasSeats = Array.isArray(data?.data) && data.data.length > 0;
    // Do NOT trust Status=1 + msg="Success" when data is empty on an open show (>10 avail seats) — catches CN01/CN93 empty-layout bugs!
    const ok = statusOk && hasSeats;
    return {
      ok,
      skipped: false,
      status: data?.Status,
      reason: ok ? 'OK' : (hasSeats ? String(data?.msg || `STATUS_${data?.Status}`) : 'EMPTY_SEAT_LAYOUT'),
    };
  } catch (err) {
    return {
      ok: false,
      skipped: false,
      status: null,
      reason: err.code === 'ECONNABORTED' ? `TIMEOUT_${timeoutMs}ms` : (err.code || err.message),
    };
  }
}

async function probeCinemaSeatLayout(cid, sessionId) {
  const first = await probeSeatLayoutOnce(cid, sessionId);
  if (first.ok || first.skipped) return first;
  // Re-test once after brief pause to avoid false positives from transient blips
  await sleep(1000);
  return probeSeatLayoutOnce(cid, sessionId, 8000);
}

async function triggerDatabaseSyncWithRetry(cid) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    const syncRes = await axios.get(
      `${VISTA_URL}/api.asmx/DatabaseSync?strCinemaId=${cid}`,
      { timeout: 35000 }
    );
    const isSuccess = syncRes.data?.Status == 1 || syncRes.data?.Status == '1';
    const isDataTmpLock = String(syncRes.data?.data || '').toLowerCase().includes('data.tmp');
    if (isSuccess || !isDataTmpLock || attempt === 2) {
      return syncRes;
    }
    console.warn(`  [${cid}] Vista Central data.tmp lock on attempt ${attempt}; retrying in 3s...`);
    await sleep(3000);
  }
}

async function pushUrlAndDatabaseSync(cid, cinemaName, webUrl, previousUrl, urlSwitched, updateUrlAlways = true) {
  if (webUrl && (updateUrlAlways || urlSwitched)) {
    const updateUrl = `${VISTA_URL}/api.asmx/UpdateCinemawebservicesURL?strCinemaId=${cid}&strWebServiceURL=${encodeURIComponent(webUrl)}`;
    try {
      const updateRes = await axios.get(updateUrl, { timeout: 12000 });
      const vistaLogStatus = updateRes.data?.Status == 1 ? 'Success' : 'Failed';
      await createVistaLog(
        null, null, 'Cinema', 'UpdateCinemawebservicesURL',
        updateUrl, updateRes.data, vistaLogStatus,
        cid,
        {
          cinemaName,
          triggerSource: 'auto-15m',
          previousUrl,
          updatedToUrl: webUrl,
          urlSwitched,
          switchedAt: new Date().toISOString(),
        }
      );
    } catch (urlErr) {
      console.warn(`  [${cid}] UpdateCinemawebservicesURL warning: ${urlErr.message}`);
      await createVistaLog(
        null, null, 'Cinema', 'UpdateCinemawebservicesURL',
        updateUrl, urlErr.response?.data || { error: urlErr.message }, 'Failed',
        cid,
        {
          cinemaName,
          triggerSource: 'auto-15m',
          previousUrl,
          attemptedUrl: webUrl,
          urlSwitched,
          errorMessage: urlErr.message,
        }
      );
    }
    await sleep(1500);
  }

  const dbSyncUrl = `${VISTA_URL}/api.asmx/DatabaseSync?strCinemaId=${cid}`;
  try {
    const syncRes = await triggerDatabaseSyncWithRetry(cid);
    const isSuccess = syncRes.data?.Status == 1 || syncRes.data?.Status == '1';
    await createVistaLog(
      null, null, 'Cinema', 'DatabaseSync',
      dbSyncUrl, syncRes.data, isSuccess ? 'Success' : 'Failed',
      cid,
      {
        cinemaName,
        triggerSource: 'auto-15m',
        activeUrl: webUrl,
        urlSwitched,
      }
    );
    return { syncRes, isSuccess };
  } catch (err) {
    await createVistaLog(
      null, null, 'Cinema', 'DatabaseSync',
      dbSyncUrl, err.response?.data || { error: err.message }, 'Failed',
      cid,
      {
        cinemaName,
        triggerSource: 'auto-15m',
        activeUrl: webUrl,
        urlSwitched,
        errorMessage: err.message,
      }
    );
    throw err;
  }
}

function acquireLock() {
  if (fs.existsSync(LOCK_FILE)) {
    try {
      const stat = fs.statSync(LOCK_FILE);
      const lockAgeMs = Date.now() - stat.mtimeMs;
      const pid = fs.readFileSync(LOCK_FILE, 'utf8').trim();
      if (pid) {
        const pidNum = Number(pid);
        process.kill(pidNum, 0);
        if (lockAgeMs > MAX_LOCK_AGE_MS) {
          console.warn(`[${new Date().toISOString()}] Lock PID ${pidNum} exceeded ${(MAX_LOCK_AGE_MS / 60000).toFixed(0)}m (${(lockAgeMs / 60000).toFixed(1)}m old). Killing hung process and continuing.`);
          try { process.kill(pidNum, 'SIGKILL'); } catch {}
        } else {
          console.log(`[${new Date().toISOString()}] Sync already running with PID ${pid}. Skipping this run.`);
          process.exit(0);
        }
      }
    } catch (e) {
      // Process is not running; stale lock file
      console.log(`[${new Date().toISOString()}] Stale lock file found. Overwriting lock.`);
    }
  }
  try {
    fs.writeFileSync(LOCK_FILE, String(process.pid));
  } catch (err) {
    console.warn('Could not write lock file:', err.message);
  }
}

function releaseLock() {
  try {
    if (fs.existsSync(LOCK_FILE)) {
      const pid = fs.readFileSync(LOCK_FILE, 'utf8').trim();
      if (pid === String(process.pid)) {
        fs.unlinkSync(LOCK_FILE);
      }
    }
  } catch (e) {
    // Ignore cleanup error
  }
}

process.on('exit', releaseLock);
process.on('SIGINT', () => { releaseLock(); process.exit(1); });
process.on('SIGTERM', () => { releaseLock(); process.exit(1); });
process.on('uncaughtException', (err) => {
  console.error('Uncaught exception in sync worker:', err);
  releaseLock();
  process.exit(1);
});
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection in sync worker:', reason);
  releaseLock();
  process.exit(1);
});

async function main() {
  acquireLock();
  console.log(`[${new Date().toISOString()}] ================= Starting 15-Min Connectivity Check & Sync =================`);
  await mongoose.connect(MONGO_URL, {
    serverSelectionTimeoutMS: 15000,
    socketTimeoutMS: 30000,
  });
  console.log('Connected to MongoDB successfully');

  let syncHistoryDoc = null;
  try {
    syncHistoryDoc = await SyncHistory.create({
      startTime: new Date(),
      status: 'running',
    });
  } catch (shErr) {
    console.warn('SyncHistory create warning:', shErr.message);
  }

  let totalShowsAdded = 0;
  let totalMoviesProcessed = 0;
  let totalPricesAdded = 0;

  try {
  // 1. Fetch all active cinemas
  const activeCinemas = await Cinema.find({
    cinemaId: { $ne: null },
    deletedStatus: 0,
    isActive: true,
  }).sort({ cinemaId: 1 });

  console.log(`Found ${activeCinemas.length} active cinemas in database.`);
  const cinemaMap = new Map(activeCinemas.map(c => [c.cinemaId.toUpperCase(), c]));

  if (syncHistoryDoc) {
    await SyncHistory.updateOne({ _id: syncHistoryDoc._id }, { $set: { totalCinemas: activeCinemas.length } }).catch(() => {});
  }

  // 2. Identify cinemas needing DatabaseSync / failover on Vista Central
  const now = new Date();
  const showsCollection = mongoose.connection.db.collection('shows');
  const cinemasCollection = mongoose.connection.db.collection('cinemas');

  // Find cinemas with active future shows in MongoDB
  const cinemasWithFutureShows = new Set(
    await showsCollection.distinct('cinemaId', {
      isActive: true,
      deletedStatus: 0,
      sessionRealShow: { $gte: now },
    })
  );

  // Pick one upcoming open show per cinema with >10 available seats (so sold-out shows never cause false positives)
  const openSampleShows = await showsCollection.aggregate([
    { $match: { isActive: true, deletedStatus: 0, sessionRealShow: { $gte: now }, screenStatus: 'O', sessionSeatsAvail: { $gt: 10 } } },
    { $sort: { sessionSeatsAvail: -1, sessionRealShow: 1 } },
    { $group: { _id: '$cinemaId', sessionId: { $first: '$sessionId' } } }
  ]).toArray();
  const sampleShowMap = new Map(openSampleShows.map(s => [String(s._id || '').toUpperCase(), s.sessionId]));

  // 2a. LIVE GetSeatLayout health probe across ALL active cinemas (catches dead/hung POS immediately!)
  console.log(`\nRunning live GetSeatLayout health probe for all ${activeCinemas.length} cinemas...`);
  const seatFailMap = new Map(); // cid -> reason
  const probeStart = Date.now();
  for (let i = 0; i < activeCinemas.length; i += SEAT_PROBE_CONCURRENCY) {
    const batch = activeCinemas.slice(i, i + SEAT_PROBE_CONCURRENCY);
    await Promise.all(batch.map(async (c) => {
      const cid = c.cinemaId.toUpperCase();
      const sessId = sampleShowMap.get(cid);
      if (!sessId) return;
      const probe = await probeCinemaSeatLayout(cid, sessId);
      if (!probe.ok && !probe.skipped) {
        seatFailMap.set(cid, probe.reason);
      }
    }));
  }
  console.log(`Live seat probe completed in ${((Date.now() - probeStart) / 1000).toFixed(1)}s — failing cinemas: ${seatFailMap.size}${seatFailMap.size ? ' (' + [...seatFailMap.keys()].join(', ') + ')' : ''}`);

  const seatFailCinemas = []; // Live GetSeatLayout failed — highest priority, ALWAYS retried
  const urgentCinemas = [];   // 0 future shows in MongoDB — ALWAYS retried
  const failedCinemas = [];   // Last DatabaseSync failed — ALWAYS retried every 15m (no 2h cooldown!)
  const routineCinemas = [];  // Healthy cinemas due for routine DatabaseSync (> 2 hours)

  for (const c of activeCinemas) {
    const cid = c.cinemaId.toUpperCase();
    const hasShows = cinemasWithFutureShows.has(cid);
    const seatFailReason = seatFailMap.get(cid);
    const lastDbSync = c.lastVistaDbSync ? new Date(c.lastVistaDbSync).getTime() : 0;
    const timeSinceLastDbSync = Date.now() - lastDbSync;

    if (seatFailReason) {
      seatFailCinemas.push({ cinema: c, reason: `SEAT_FAIL: ${seatFailReason}` });
    } else if (!hasShows) {
      urgentCinemas.push(c);
    } else if (c.lastVistaDbSyncStatus === false) {
      failedCinemas.push(c);
    } else if (timeSinceLastDbSync > DBSYNC_INTERVAL_MS) {
      routineCinemas.push({ cinema: c, lastDbSync });
    }
  }

  // Sort routine cinemas by oldest lastDbSync first (LRU)
  routineCinemas.sort((a, b) => a.lastDbSync - b.lastDbSync);

  // Combine candidates: SEAT_FAIL, URGENT, and RETRY always run (no cap/cooldown); ROUTINE fills remaining slots up to MAX_DBSYNC_PER_RUN
  const toSyncSet = new Set();
  const dbsyncCandidates = [];

  for (const item of seatFailCinemas) {
    if (!toSyncSet.has(item.cinema.cinemaId)) {
      toSyncSet.add(item.cinema.cinemaId);
      dbsyncCandidates.push({ cinema: item.cinema, reason: item.reason, isUnhealthy: true });
    }
  }

  for (const c of urgentCinemas) {
    if (!toSyncSet.has(c.cinemaId)) {
      toSyncSet.add(c.cinemaId);
      dbsyncCandidates.push({ cinema: c, reason: 'URGENT: 0 future shows in DB', isUnhealthy: true });
    }
  }

  for (const c of failedCinemas) {
    if (!toSyncSet.has(c.cinemaId)) {
      toSyncSet.add(c.cinemaId);
      dbsyncCandidates.push({ cinema: c, reason: 'RETRY: previous DatabaseSync failed', isUnhealthy: true });
    }
  }

  for (const item of routineCinemas) {
    if (!toSyncSet.has(item.cinema.cinemaId) && dbsyncCandidates.length < MAX_DBSYNC_PER_RUN) {
      toSyncSet.add(item.cinema.cinemaId);
      const hoursAgo = item.lastDbSync ? ((Date.now() - item.lastDbSync) / (3600 * 1000)).toFixed(1) : 'never';
      dbsyncCandidates.push({ cinema: item.cinema, reason: `ROUTINE: last synced ${hoursAgo}h ago`, isUnhealthy: false });
    }
  }

  console.log(`\nCinemas selected for Vista Central DatabaseSync: ${dbsyncCandidates.length}`);
  for (const item of dbsyncCandidates) {
    console.log(`  - [${item.cinema.cinemaId}] ${item.cinema.displayName || item.cinema.cinemaName} (${item.reason})`);
  }

  // 3. Execute DatabaseSync + multi-URL failover (URL1 -> URL2 -> URL3) verified by GetSeatLayout
  const alertState = loadAlertState();
  const newlyAlerted = [];
  const recoveredAlerts = [];
  const attemptedFailSet = new Set();
  const attemptedOkSet = new Set();

  if (dbsyncCandidates.length > 0) {
    console.log('\nExecuting Vista Central DatabaseSync & failover sequentially...');
    for (const item of dbsyncCandidates) {
      const cid = item.cinema.cinemaId.toUpperCase();
      const cName = item.cinema.displayName || item.cinema.cinemaName;
      const sampleSessId = sampleShowMap.get(cid);
      const startCinemaSync = Date.now();
      const primaryUrl = (item.cinema.cinemaWebServiceUrl || '').trim();
      const allUrls = getDistinctCandidateUrls(item.cinema);

      try {
        let isRecovered = false;
        let lastSyncRes = null;

        if (allUrls.length === 0) {
          console.warn(`  [${cid}] No cinemaWebServiceUrl configured in DB!`);
          attemptedFailSet.add(cid);
          await cinemasCollection.updateOne(
            { cinemaId: cid },
            { $set: { lastVistaDbSync: new Date(), lastVistaDbSyncStatus: false } }
          );
          continue;
        }

        // Order candidate URLs: check EC2 reachability in parallel, try reachable ones first (primary first),
        // and only skip trying unreachable ones if a reachable one exists; if NONE are reachable from EC2,
        // still try primary (and alternates) via Vista Central in case Vista Central has a separate route.
        const reachabilityResults = await Promise.all(
          allUrls.map(async (url) => ({ url, reachable: await isUrlReachable(url) }))
        );
        const reachableUrls = reachabilityResults.filter(r => r.reachable).map(r => r.url);
        const unreachableUrls = reachabilityResults.filter(r => !r.reachable).map(r => r.url);
        const orderedCandidates = reachableUrls.length > 0
          ? [...reachableUrls, ...unreachableUrls]
          : allUrls;

        let workingUrl = null;
        let attemptCount = 0;

        for (const candidateUrl of orderedCandidates) {
          // For routine healthy cinemas, only try alternates if primary fails
          if (!item.isUnhealthy && attemptCount > 0 && isRecovered) break;
          // Avoid wasting 35s+ on unreachable URLs when at least one EC2-reachable URL exists
          const isUnreachableFromEc2 = unreachableUrls.includes(candidateUrl);
          if (isUnreachableFromEc2 && reachableUrls.length > 0) continue;
          attemptCount++;

          const switched = !!primaryUrl && candidateUrl.toLowerCase() !== primaryUrl.toLowerCase();
          console.log(`  [${cid}] Trying ${switched ? 'backup URL' : 'primary URL'}: ${candidateUrl}${isUnreachableFromEc2 ? ' (EC2 ping failed; testing via Vista Central)' : ''}`);

          let dbOk = false;
          try {
            const result = await pushUrlAndDatabaseSync(cid, cName, candidateUrl, primaryUrl, switched, item.isUnhealthy || switched);
            lastSyncRes = result.syncRes;
            dbOk = result.isSuccess;
          } catch (err) {
            console.warn(`  [${cid}] DatabaseSync error on ${candidateUrl}: ${err.message}`);
          }

          // Verify actual booking connectivity with GetSeatLayout (when we have an open show)
          let seatOk = dbOk;
          if (sampleSessId) {
            const verify = await probeSeatLayoutOnce(cid, sampleSessId, 8000);
            if (verify.ok) {
              seatOk = true;
            } else if (item.isUnhealthy) {
              seatOk = false;
              console.warn(`  [${cid}] Post-sync GetSeatLayout still failing on ${candidateUrl}: ${verify.reason}`);
            }
          }

          if (seatOk) {
            isRecovered = true;
            workingUrl = candidateUrl;
            if (switched) {
              // Promote working URL to cinemaWebServiceUrl, keep old primary in cinemaWebServiceUrl2
              const remaining = allUrls.filter(u => u.toLowerCase() !== candidateUrl.toLowerCase());
              await cinemasCollection.updateOne(
                { cinemaId: cid, deletedStatus: 0 },
                {
                  $set: {
                    cinemaWebServiceUrl: candidateUrl,
                    cinemaWebServiceUrl2: remaining[0] || primaryUrl || null,
                    ...(remaining[1] ? { cinemaWebServiceUrl3: remaining[1] } : {}),
                  }
                }
              );
              console.log(`  [${cid}] ✓ Failover succeeded! Promoted ${candidateUrl} to primary POS URL.`);
            }
            break;
          }

          // If this cinema has no distinct backup URL, don't retry anything else
          if (allUrls.length === 1) {
            console.warn(`  [${cid}] No backup URL configured in MongoDB (only ${primaryUrl}).`);
            break;
          }
          await sleep(1500);
        }

        const duration = ((Date.now() - startCinemaSync) / 1000).toFixed(1);
        if (isRecovered) {
          attemptedOkSet.add(cid);
          console.log(`  [${cid}] ✓ Connectivity verified in ${duration}s (URL: ${workingUrl}, DB Status: ${lastSyncRes?.data?.Status})`);
        } else {
          attemptedFailSet.add(cid);
          console.error(`  [${cid}] ✗ Still unreachable/failing after trying ${attemptCount} URL(s) in ${duration}s — will retry in 15 min`);
        }

        await cinemasCollection.updateOne(
          { cinemaId: cid },
          {
            $set: {
              lastVistaDbSync: new Date(),
              lastVistaDbSyncStatus: isRecovered,
            }
          }
        );
      } catch (err) {
        attemptedFailSet.add(cid);
        const duration = ((Date.now() - startCinemaSync) / 1000).toFixed(1);
        console.error(`  [${cid}] DatabaseSync FAILED in ${duration}s: ${err.message}`);
        await cinemasCollection.updateOne(
          { cinemaId: cid },
          {
            $set: {
              lastVistaDbSync: new Date(),
              lastVistaDbSyncStatus: false,
            }
          }
        );
      }

      // 2s pause between cinemas to avoid Vista Central temporary file locking (data.tmp)
      await sleep(2000);
    }
  }

  // Update deduplicated outage/recovery alert state
  for (const cid of attemptedFailSet) {
    const prev = alertState[cid] || { fails: 0, lastAlertAt: 0 };
    const nextFails = prev.fails + 1;
    const dueForAlert = nextFails >= 2 && (Date.now() - prev.lastAlertAt >= ALERT_REPEAT_MS);
    alertState[cid] = {
      fails: nextFails,
      lastAlertAt: dueForAlert ? Date.now() : prev.lastAlertAt,
      name: cinemaMap.get(cid)?.displayName || cinemaMap.get(cid)?.cinemaName || cid,
      url: cinemaMap.get(cid)?.cinemaWebServiceUrl || '',
    };
    if (dueForAlert) newlyAlerted.push({ cid, ...alertState[cid] });
  }
  for (const cid of Object.keys(alertState)) {
    const verifiedHealthy = attemptedOkSet.has(cid) || (sampleShowMap.has(cid) && !seatFailMap.has(cid));
    if (!attemptedFailSet.has(cid) && verifiedHealthy) {
      if (alertState[cid].lastAlertAt > 0) {
        recoveredAlerts.push({ cid, name: alertState[cid].name });
      }
      delete alertState[cid];
    }
  }
  saveAlertState(alertState);

  if (newlyAlerted.length > 0) {
    const lines = newlyAlerted.map(a => `- [${a.cid}] ${a.name} (${a.fails} consecutive failed checks) | URL: ${a.url}`);
    await sendSyncAlert(
      `${newlyAlerted.length} cinema(s) unreachable`,
      `The following cinema server(s) failed connectivity / GetSeatLayout checks on consecutive 15-minute runs:\n\n${lines.join('\n')}\n\nAuto-sync will keep retrying every 15 minutes until reconnected.`,
      newlyAlerted.map(a => a.cid)
    );
  }
  if (recoveredAlerts.length > 0) {
    const lines = recoveredAlerts.map(a => `- [${a.cid}] ${a.name} is back online`);
    await sendSyncAlert(
      `${recoveredAlerts.length} cinema(s) recovered`,
      `Connectivity has been restored:\n\n${lines.join('\n')}`,
      recoveredAlerts.map(a => a.cid)
    );
  }

  // 4. Pre-fetch Global Sessions from Vista Central
  console.log('\nFetching global sessions from Vista Central...');
  let globalSessions = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const sessRes = await axios.get(`${VISTA_URL}/api.asmx/GetAllSession?test=string`, { timeout: 60000 });
      if (sessRes?.data?.Status == 1) {
        globalSessions = sessRes;
        const total = sessRes.data?.data?.SessionList?.length || 0;
        console.log(`✓ Fetched ${total} global sessions from Vista Central.`);
        break;
      }
    } catch (e) {
      console.warn(`Attempt ${attempt} to fetch GetAllSession failed: ${e.message}`);
      if (attempt < 3) await sleep(2000);
    }
  }

  // 5. Pre-fetch Global Movies/Details from Vista Central
  console.log('Fetching global movie details from Vista Central...');
  let globalDetails = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const detRes = await axios.get(`${VISTA_URL}/api.asmx/GetAllDetails?test=string`, { timeout: 90000 });
      if (detRes?.data?.Status == 1) {
        globalDetails = detRes;
        const total = detRes.data?.data?.Fillmlist?.length || 0;
        console.log(`✓ Fetched ${total} global movies from Vista Central.`);
        break;
      }
    } catch (e) {
      console.warn(`Attempt ${attempt} to fetch GetAllDetails failed: ${e.message}`);
      if (attempt < 3) await sleep(2000);
    }
  }

  if (!globalSessions) {
    throw new Error('Fatal: Could not retrieve sessions from Vista Central. Aborting sync.');
  }

  // 6. Build in-memory lookup maps for high performance
  const allExistingMovies = await Movie.find({ deletedStatus: 0 });
  const movieMapByCinema = new Map();
  for (const m of allExistingMovies) {
    if (!m.cinemaId || !m.filmCode) continue;
    const cid = m.cinemaId.toUpperCase();
    if (!movieMapByCinema.has(cid)) movieMapByCinema.set(cid, new Map());
    movieMapByCinema.get(cid).set(m.filmCode.trim().toUpperCase(), m._id);
  }

  const allExistingPrices = await Price.find();
  const priceMapByCinema = new Map();
  for (const p of allExistingPrices) {
    if (!p.cinemaId || !p.pGroupCode) continue;
    const cid = p.cinemaId.toUpperCase();
    if (!priceMapByCinema.has(cid)) priceMapByCinema.set(cid, new Map());
    priceMapByCinema.get(cid).set(p.pGroupCode.trim().toUpperCase(), p._id);
  }

  // 7. Sync each cinema into MongoDB
  console.log(`\nBeginning batch data sync into MongoDB for ${activeCinemas.length} cinemas...`);
  let successCount = 0;
  let failCount = 0;

  for (const cinema of activeCinemas) {
    const cid = cinema.cinemaId.toUpperCase();
    const cName = cinema.displayName || cinema.cinemaName;
    const startCinema = Date.now();

    try {
      // Step A: Movie Sync
      const movieRes = await movieSync(cid, globalDetails, cinemaMap);
      if (movieRes?.movieResultMap) {
        movieMapByCinema.set(cid, movieRes.movieResultMap);
      }
      totalMoviesProcessed += movieRes?.count || 0;

      // Step B: Show Sync
      const cinemaMovieMap = movieMapByCinema.get(cid) || null;
      const cinemaPriceMap = priceMapByCinema.get(cid) || null;
      const showsSynced = await showSync(cid, globalSessions, cinemaMap, cinemaMovieMap, cinemaPriceMap);
      totalShowsAdded += showsSynced || 0;

      // Step C: Today Show Sync
      try {
        await todayShowSync(cid, globalSessions, cinemaMap, cinemaMovieMap, cinemaPriceMap);
      } catch (tsErr) {
        // Non-blocking
      }

      // Step D: Prices
      try {
        const pRes = await priceDataSyncCinemaWise(cid, globalDetails, cinemaMap);
        totalPricesAdded += pRes?.count || 0;
      } catch (pErr) {
        // Non-blocking
      }

      const elapsed = ((Date.now() - startCinema) / 1000).toFixed(1);
      console.log(`[${cid}] ${cName} -> Synced in ${elapsed}s (shows: ${showsSynced || 0})`);

      await Cinema.updateOne(
        { cinemaId: cid },
        { $set: { lastSync: new Date(), lastSyncStatus: true } }
      );
      successCount++;
    } catch (cErr) {
      console.error(`[${cid}] ${cName} -> ERROR: ${cErr.message}`);
      await Cinema.updateOne(
        { cinemaId: cid },
        { $set: { lastSync: new Date(), lastSyncStatus: false } }
      );
      failCount++;
    }
  }

  // 8. Clear local caches (note: PM2 web process has its own in-memory NodeCache with 10-30m TTL)
  try {
    cacheHelper.deleteManyCache([cacheKeys.upcomingMovieData]);
    cacheHelper.deleteKeysByPrefix('region_movies_data_');
    cacheHelper.deleteKeysByPrefix('recent_release_region_movie_data_');
  } catch (cErr) {
    console.warn('Cache clear note:', cErr.message);
  }

  // 9. Verification Summary
  const endNow = new Date();
  const totalActiveShows = await mongoose.connection.db.collection('shows').countDocuments({
    isActive: true,
    deletedStatus: 0,
    sessionRealShow: { $gte: endNow },
  });

  const activeCinemasWithShows = await mongoose.connection.db.collection('shows').distinct('cinemaId', {
    isActive: true,
    deletedStatus: 0,
    sessionRealShow: { $gte: endNow },
  });

  if (syncHistoryDoc) {
    await SyncHistory.updateOne(
      { _id: syncHistoryDoc._id },
      {
        $set: {
          endTime: new Date(),
          status: failCount === activeCinemas.length ? 'failed' : 'completed',
          moviesAdded: totalMoviesProcessed,
          showsAdded: totalShowsAdded,
          pricesAdded: totalPricesAdded,
          totalCinemas: activeCinemas.length,
          cinemasSynced: successCount,
        },
      }
    ).catch(() => {});
  }

  console.log(`\n=================== SYNC SUMMARY ===================`);
  console.log(`Cinemas Processed: ${activeCinemas.length} (Success: ${successCount}, Failed: ${failCount})`);
  console.log(`Total Future Shows in MongoDB: ${totalActiveShows}`);
  console.log(`Cinemas with Active Future Shows: ${activeCinemasWithShows.length} / ${activeCinemas.length}`);

  const missingCinemas = activeCinemas.map(c => c.cinemaId.toUpperCase()).filter(cid => !activeCinemasWithShows.includes(cid));
  if (missingCinemas.length > 0) {
    console.log(`⚠️ Cinemas without future shows: ${missingCinemas.join(', ')}`);
  } else {
    console.log(`✓ 100% of active cinemas have valid future shows!`);
  }
  console.log(`====================================================\n`);

  await mongoose.disconnect();
  } catch (err) {
    if (syncHistoryDoc) {
      await SyncHistory.updateOne(
        { _id: syncHistoryDoc._id },
        {
          $set: {
            endTime: new Date(),
            status: 'failed',
            error: err.message,
          },
        }
      ).catch(() => {});
    }
    throw err;
  }
}

main().catch(async (err) => {
  console.error('Fatal sync failure:', err);
  await sendSyncAlert('Fatal sync worker failure', err.stack || err.message || String(err)).catch(() => {});
  process.exit(1);
});
