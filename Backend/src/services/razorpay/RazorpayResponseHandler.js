import dotenv from "dotenv";
dotenv.config();
import axios from "axios";
import { StatusCodes } from "http-status-codes";
import mongoose from "mongoose";
import moment from "moment-timezone";
import { v4 as uuidv4 } from "uuid";

import { razorpayInstance, verifyPaymentSignature, verifyWebhookSignature } from "./RazorpayService.js";
import { refundRazorpay } from "./RazorpayRequestHandler.js";
import Transaction from "../../models/Transaction.js";
import SubscriptionTransaction from "../../models/SubscriptionTransaction.js";
import SubscriberMembership from "../../models/SubscriptionMembership.js";
import SubscriptionMembership from "../../models/SubscriptionMembership.js";
import SubscriptionWelcomeGift from "../../models/SubscriptionWelcomeGift.js";
import Subscription from "../../models/Subscription.js";
import CCAvenueSMSMail from "../../models/CCAvenueSMSMail.js";
import { Notification } from "../../models/Notification.js";
import { User } from "../../models/User.js";
import GeneralSetting from "../../models/GeneralSetting.js";
import ResponseMessage from "../../utils/ResponseMessage.js";
import { sendToWebhookApi, smsSend2Digital, sendPopcornOfferSMSIfEligible } from "../../services/CommanService.js";
import { BookingFailed, bookingSuccess } from "../../utils/Mailers.js";
import { userNotification } from "../Notification.js";
import { createLog } from "../LogsServices.js";
import calculateAndSaveCoins, { processCoinRedemption } from "../../controller/user/RewardsController.js";
import { processOrderAttribution } from "../WhatsAppConversionService.js";
import { executeVistaCommitWithDiscountFallback, formatCommitBookingData } from "../vistaServices/VistaPaymentHelper.js";
import Coupon from "../../models/Coupons.js";
import { normalizePhoneNumber } from "../../utils/phoneNormalizer.js";
import { continueTransService } from "../vistaServices/AddSeatsExService.js";

// ---------------------------------------------------------------------------
// Ticket booking — verify Razorpay payment & commit Vista booking
// ---------------------------------------------------------------------------
//
// REQUEST BODY (sent by frontend after Razorpay popup closes):
//   paymentStatus          : "success" | "failed" | "cancelled"
//   razorpay_payment_id    : (on success only)
//   razorpay_order_id      : (on success only)
//   razorpay_signature     : (on success only)
//   transId                : internal transaction ID
//   cinemaId               : cinema ObjectId
//   sessionId              : Vista session ID
//   userId                 : user ObjectId
//
// STATUS VALUES written to Transaction.status:
//   4  — payment received from Razorpay (before Vista commit)
//   1  — ticket fully booked (Vista CommitBookingEx succeeded)
//   3  — refunded (auto-refund after Vista failure)
//   5  — payment / booking failed
//
// LOGS written to Transaction.logs array:
//   { paymentSuccess : Date }   — payment verified by HMAC
//   { ticketBooked  : Date }   — Vista commit succeeded
//   { ticketFailed  : Date }   — Vista commit failed
//   { paymentFailed : Date }   — payment failed or session expired
//
// createLog entries (separate Logs collection):
//   logType: "paymentResponse"      — payment verify result
//   logType: "vistaBookingResponse" — Vista commit result
// ---------------------------------------------------------------------------

/**
 * Helper to call Vista CommitBookingEx with automatic retry on transient failures.
 */
export const callVistaCommitWithRetry = async (vistaConfig, retries = 3, delayMs = 1200) => {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const response = await axios.request({ ...vistaConfig, timeout: 25000 });
      if (response?.data?.Status == 1) {
        return response;
      }
      const dataStr = JSON.stringify(response?.data || "");
      // If already committed in Vista, treat immediately as success!
      if (
        dataStr.toLowerCase().includes("already committed") ||
        dataStr.toLowerCase().includes("already finalised") ||
        dataStr.toLowerCase().includes("already finalized") ||
        dataStr.toLowerCase().includes("already booked") ||
        dataStr.toLowerCase().includes("cannot commit a completed transaction")
      ) {
        return response;
      }
      // The central API could not reach the cinema, so the commit never ran: safe to retry.
      const cinemaUnreachable =
        /unable to connect|could not connect|timed out|underlying connection was closed|remote name could not be resolved/i.test(
          dataStr
        );
      if (cinemaUnreachable && attempt < retries) {
        const backoff = delayMs * attempt;
        console.warn(`[VistaRetry] Cinema unreachable on attempt ${attempt}, retrying in ${backoff}ms...`);
        await new Promise((r) => setTimeout(r, backoff));
        continue;
      }
      // Vista answered with a definitive failure. Per the Bigtree Remote API doc, a failed
      // CommitBookEx means the transaction must be re-initiated, so resending it cannot succeed.
      console.warn(`[VistaRetry] Commit rejected by Vista on attempt ${attempt}, not retrying:`, dataStr.slice(0, 300));
      return response;
    } catch (err) {
      const errStr = String(err?.response?.data || err?.message || "");
      // If error message indicates booking is already committed, return success object
      if (
        errStr.toLowerCase().includes("already committed") ||
        errStr.toLowerCase().includes("already finalised") ||
        errStr.toLowerCase().includes("already finalized") ||
        errStr.toLowerCase().includes("already booked")
      ) {
        return { data: { Status: 1, data: "already_committed_recovered", msg: "Recovered from already committed state" } };
      }
      if (attempt < retries) {
        const backoff = delayMs * attempt;
        console.warn(`[VistaRetry] Network error on attempt ${attempt} (${err.message}), retrying in ${backoff}ms...`);
        await new Promise((r) => setTimeout(r, backoff));
      } else {
        throw err;
      }
    }
  }
};

export const paymentResponse = async (req, res) => {
  try {
    const {
      razorpay_payment_id,
      razorpay_order_id,
      razorpay_signature,
      transId,
      cinemaId,
      sessionId,
      userId,
      paymentStatus,
      appliedRewardPoints,
      error: razorpayError, // Razorpay error object forwarded by frontend on failure
      utm_source,
      utm_campaign,
      phone,
    } = req.body;

    // Persist UTM and phone if provided at verification (protect existing whatsapp/justdial attribution)
    const reqUserAgent = req.headers["user-agent"] || "";
    const reqReferer = req.headers["referer"] || req.headers["referrer"] || "";
    const isWhatsAppClient = /WA4A|WAiOS|WhatsApp/i.test(reqUserAgent) || /whatsapp|com\.whatsapp|l\.wl\.co/i.test(reqReferer);
    const isJustDialClient = /Justdial/i.test(reqUserAgent) || /justdial\.com|jdmagicbox\.com/i.test(reqReferer);

    let resolvedSource = utm_source ? String(utm_source).toLowerCase().trim() : null;
    if (resolvedSource === "whatsapp" || resolvedSource === "wa" || resolvedSource === "wp" || resolvedSource?.startsWith("wp_")) {
      resolvedSource = "whatsapp";
    } else if (
      resolvedSource === "justdial" ||
      resolvedSource === "jd" ||
      resolvedSource === "just_dial" ||
      resolvedSource === "just-dial" ||
      resolvedSource?.startsWith("jd_")
    ) {
      resolvedSource = "justdial";
    }
    if ((!resolvedSource || resolvedSource === "direct") && isWhatsAppClient) {
      resolvedSource = "whatsapp";
    } else if ((!resolvedSource || resolvedSource === "direct") && isJustDialClient) {
      resolvedSource = "justdial";
    }

    if (transId) {
      try {
      const currentTx = await Transaction.findOne({ initTransId: transId }, { utm_source: 1 }).lean();
      const existingSource = currentTx?.utm_source;
      const isExistingTracked =
        existingSource === "wp" ||
        existingSource === "whatsapp" ||
        existingSource === "jd" ||
        existingSource === "justdial";
      const isNewTracked =
        resolvedSource === "whatsapp" ||
        resolvedSource === "wp" ||
        resolvedSource === "justdial" ||
        resolvedSource === "jd";
      const shouldUpdateSource = resolvedSource && (!isExistingTracked || isNewTracked);

      if (shouldUpdateSource || utm_campaign || phone) {
        await Transaction.updateOne(
          { initTransId: transId },
          {
            $set: {
              ...(shouldUpdateSource ? { utm_source: resolvedSource } : {}),
              ...(utm_campaign ? { utm_campaign: String(utm_campaign).toLowerCase().trim() } : {}),
              ...(phone ? { normalized_phone: normalizePhoneNumber(phone) } : {}),
            },
          }
        ).catch(() => {});
      }
      } catch (utmErr) {
        console.warn("Non-fatal error updating UTM/phone in paymentResponse:", utmErr?.message);
      }
    }

    // ── TOP-LEVEL IDEMPOTENCY GUARD: Never re-process an already confirmed transaction!
    if (transId) {
      const existingTx = await Transaction.findOne({ initTransId: transId });
      if (existingTx && (existingTx.status === 1 || existingTx.commitStatus === true)) {
        console.log(`[paymentResponse] Idempotency Hit: Transaction ${transId} is already confirmed (status: 1, commitStatus: true). Returning confirmation immediately.`);
        return res.status(StatusCodes.OK).json({
          status: StatusCodes.OK,
          message: "Booking confirmed",
          redirectUrl: `/confirmation-screen?transId=${transId}`,
        });
      }
    }

    // ── 1. Load user ──────────────────────────────────────────────────────────
    const user = await User.findById(userId);
    if (!user) {
      console.error(`User not found: ${userId}`);
      return res.status(StatusCodes.NOT_FOUND).json({
        status: StatusCodes.NOT_FOUND,
        message: "User not found",
        redirectUrl: `/transaction-failed?transId=${transId}`,
      });
    }

    // ── 2. Payment failed / cancelled by user ─────────────────────────────────
    //   DB  → Transaction / SubscriptionTransaction  status: 5
    //   Log → Transaction.logs  { paymentFailed: Date }
    // ─────────────────────────────────────────────────────────────────────────
    if (paymentStatus !== "success") {
      // ── CRITICAL GUARD: Never overwrite an already confirmed/booked transaction
      const existingTx = await Transaction.findOne({ initTransId: transId });
      if (existingTx && (existingTx.status === 1 || existingTx.commitStatus === true)) {
        console.log(`[paymentResponse] Transaction ${transId} is already confirmed (status: 1). Ignoring subsequent '${paymentStatus}' event.`);
        return res.status(StatusCodes.OK).json({
          status: StatusCodes.OK,
          message: "Booking already confirmed",
          redirectUrl: `/confirmation-screen?transId=${transId}`,
        });
      }

      // Build full payment response — capture every field Razorpay sends so the
      // record is useful for debugging and manual refund lookups.
      const failedPaymentData = {
        order_status: paymentStatus,
        ...(razorpay_payment_id && { razorpay_payment_id }),
        ...(razorpay_order_id && { razorpay_order_id }),
        ...(razorpayError && { error: razorpayError }),
      };

      createLog({
        transaction_id: transId,
        type: "Booking",
        step: {
          success: false,
          logType: "paymentResponse",
          message: `Payment ${paymentStatus}`,
          error: failedPaymentData,
          timestamp: new Date().toISOString(),
        },
      });

      // DB → Transaction / SubscriptionTransaction
      //   paymentResponse  : failedPaymentData  (full Razorpay fields)
      //   paymentsStatus   : false
      //   status           : 2 (if cancelled/abandoned) | 5 (if gateway error)
      //   logs             : push { userCancelled: Date } or { paymentFailed: Date }
      const isCancelled = paymentStatus === "cancelled" || paymentStatus === "user_cancelled";
      const targetStatus = isCancelled ? 2 : 5;

      await _handlePaymentFailedDb(transId, failedPaymentData, user._id, targetStatus);

      // Send email + SMS for failures (not for user-cancelled)
      if (!isCancelled) {
        await _sendFailureNotifications(user, transId, paymentStatus);
      }

      return res.status(StatusCodes.OK).json({
        status: StatusCodes.OK,
        message: isCancelled ? "Payment cancelled" : "Payment failed",
        redirectUrl: `/transaction-failed?transId=${transId}`,
      });
    }

    // ── 3. Verify HMAC-SHA256 signature ───────────────────────────────────────
    //   Razorpay signs: razorpay_order_id + "|" + razorpay_payment_id
    //   No DB write here — we don't store anything for an invalid signature
    // ─────────────────────────────────────────────────────────────────────────
    const isValid = verifyPaymentSignature(
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature
    );

    if (!isValid) {
      const isTestAttempt = razorpay_payment_id?.startsWith("pay_DEMO_") || 
                            razorpay_payment_id?.startsWith("pay_POSTMAN_") ||
                            razorpay_payment_id?.includes("FAKE") ||
                            razorpay_payment_id?.includes("TEST");

      createLog({
        transaction_id: transId,
        type: "Booking",
        step: {
          success: false,
          logType: "paymentResponse",
          message: `Razorpay signature verification failed${isTestAttempt ? " (test probe)" : ""}`,
          timestamp: new Date().toISOString(),
        },
      });

      // DB → Transaction
      //   paymentResponse  : all Razorpay fields + order_status flag
      //   paymentsStatus   : false
      //   status           : 2 (for test probes to avoid skewing metrics) | 5
      await _handlePaymentFailedDb(
        transId,
        {
          order_status: "SignatureFailed",
          isTestAttempt,
          razorpay_payment_id,
          razorpay_order_id,
          razorpay_signature,
        },
        user._id,
        isTestAttempt ? 2 : 5
      );

      return res.status(StatusCodes.BAD_REQUEST).json({
        status: StatusCodes.BAD_REQUEST,
        message: "Payment verification failed",
        redirectUrl: `/transaction-failed?transId=${transId}`,
      });
    }

    // ── 4. Signature valid — log payment confirmed ────────────────────────────
    createLog({
      transaction_id: transId,
      type: "Booking",
      step: {
        success: true,
        logType: "paymentResponse",
        message: "Payment Successful, Commit Booking Started",
        razorpay_payment_id,
        timestamp: new Date().toISOString(),
      },
    });

    // ── ATOMIC CONCURRENCY LOCK: Prevent parallel commit requests (Webhook vs Frontend Race)
    const lockAcquired = await Transaction.findOneAndUpdate(
      {
        initTransId: transId,
        status: { $nin: [1, 3] }, // Never lock if already confirmed or refunded
        $or: [
          { isCommitting: { $ne: true } },
          { commitLockAcquiredAt: { $lt: new Date(Date.now() - 35000) } }, // Auto-release stale lock if crashed > 35s
        ],
      },
      {
        $set: {
          isCommitting: true,
          commitLockAcquiredAt: new Date(),
        },
      },
      { new: true }
    );

    if (!lockAcquired) {
      console.log(`[paymentResponse] Concurrency Lock: Another thread is processing or has finalized ${transId}. Waiting for result...`);
      for (let i = 0; i < 10; i++) {
        await new Promise((r) => setTimeout(r, 1000));
        const check = await Transaction.findOne(
          { initTransId: transId },
          { status: 1, commitStatus: 1, isCommitting: 1 }
        ).lean();
        if (check && (check.status === 1 || check.commitStatus === true)) {
          console.log(`[paymentResponse] transId ${transId} confirmed by concurrent thread. Returning success.`);
          return res.status(StatusCodes.OK).json({
            status: StatusCodes.OK,
            message: "Booking confirmed",
            redirectUrl: `/confirmation-screen?transId=${transId}`,
          });
        }
        if (!check?.isCommitting) break;
      }
      const finalTx = await Transaction.findOne({ initTransId: transId }).lean();
      if (finalTx && (finalTx.status === 1 || finalTx.commitStatus === true)) {
        return res.status(StatusCodes.OK).json({
          status: StatusCodes.OK,
          message: "Booking confirmed",
          redirectUrl: `/confirmation-screen?transId=${transId}`,
        });
      }
    }

    // ── 5. Load booking data ──────────────────────────────────────────────────
    const bookingData = await Transaction.findOne(
      { initTransId: transId },
      {
        createdAt: true,
        paymentResponse: true,
        finalBookingCalculation: true,
        addSeatData: true,
        setSeatData: true,
        foodAndBvgResponse: true,
        vistaOrderUpdated: true,
      }
    ).sort({ createdAt: -1 });

    if (!bookingData) {
      console.error(`Booking data not found: ${transId}`);
      return res.status(StatusCodes.NOT_FOUND).json({
        status: StatusCodes.NOT_FOUND,
        message: "Booking data not found",
        redirectUrl: `/transaction-failed?transId=${transId}`,
      });
    }

    // ── 6. Collect coupon IDs from booking calculation ────────────────────────
    let couponIds = [];
    bookingData.finalBookingCalculation?.ticketCart?.coupons?.forEach((c) =>
      couponIds.push(c._id)
    );
    bookingData.finalBookingCalculation?.foodCart?.coupons?.forEach((c) =>
      couponIds.push(c._id)
    );

    // ── 7. Calculate booking session window (15 minutes from Transaction.createdAt)
    const sessionAgeMinutes = moment().diff(moment(bookingData?.createdAt), "minutes", true);
    const isSessionExpired = sessionAgeMinutes > 15;

    console.log("booking session expiry check - expired:", isSessionExpired, `(${sessionAgeMinutes.toFixed(1)} mins)`);

    // ── 8. Build Razorpay payment data object (stored in paymentResponse field)
    let fetchedPaymentTicket = {};
    try {
      fetchedPaymentTicket = await razorpayInstance.payments.fetch(razorpay_payment_id);
    } catch (e) {
      console.error("payments.fetch error (ticket):", e.message);
    }

    const razorpayPaymentData = {
      ...fetchedPaymentTicket,
      razorpay_payment_id,
      razorpay_order_id,
      razorpay_signature,
      order_status: "Success",
      amount: bookingData.finalBookingCalculation?.finalAmount,
    };

    // ── 9. Store payment — status: 4  ─────────────────────────────────────────

    await Transaction.findOneAndUpdate(
      { initTransId: transId },
      {
        $set: {
          paymentResponse: razorpayPaymentData,
          paymentsStatus: true,
          userId,
          couponId: couponIds,
          status: 4,
          discountCouponStatus: true,
          finalPrice: bookingData.finalBookingCalculation?.finalAmount,
        },
        $push: { logs: { paymentSuccess: new Date() } },
      }
    ).sort({ createdAt: -1 });

    // ── 11. Rewards coins (fire-and-forget — must not block response) ─────────
    calculateAndSaveCoins(transId);

    // ── 12. Session window check Booking must be completed within 10 minutes of Transaction.createdAt ──────────────────────────────────────────────

    if (isSessionExpired) {
      console.log(`Booking time exceeded 15 minutes (${sessionAgeMinutes.toFixed(1)} mins) — initiating auto-refund`);

      createLog({
        transaction_id: transId,
        type: "Booking",
        step: {
          success: false,
          logType: "vistaBookingResponse",
          message: "Ticket Booking Failed - Session Expired",
          error: "Booking time exceeded session limit (15 mins)",
          timestamp: new Date().toISOString(),
        },
      });

      // Auto-refund user immediately if payment was captured
      const shouldRefund = process.env.VISTA_TICKET_REFUND !== "false";
      let refunded = false;
      if (shouldRefund && razorpay_payment_id) {
        const refundAmt = Number(razorpayPaymentData.amount) || Number(bookingData?.finalBookingCalculation?.finalAmount) || 0;
        if (refundAmt > 0) {
          console.log(`[AutoRefund] Refunding expired session booking ${transId} for ₹${refundAmt}`);
          refunded = Boolean(await refundRazorpay(razorpay_payment_id, refundAmt, transId).catch(console.error));
        }
      }

      // Preserve status:3 (refunded) if auto-refund succeeded; otherwise mark failed (status:5)
      if (!refunded) {
        await _handlePaymentFailedDb(transId, razorpayPaymentData, userId);
      } else {
        await Transaction.updateOne({ initTransId: transId }, { $set: { isCommitting: false } }).catch(() => {});
      }

      return res.status(StatusCodes.OK).json({
        status: StatusCodes.OK,
        message: refunded ? "Booking session expired. Refund initiated." : "Booking session expired.",
        redirectUrl: `/transaction-failed?transId=${transId}`,
      });
    }

    // ── 13. Session valid — welcome gift check (await, matches CCAvenue) ──────
    await checkAndGrantWelcomeGift(userId);

    // ── 14. Vista disabled — bypass commit (dev / staging) ───────────────────
    if (process.env.VISTA_TICKET_BOOKING !== "true") {
      return res.status(StatusCodes.OK).json({
        status: StatusCodes.OK,
        message: "Booking confirmed",
        redirectUrl: `/confirmation-screen?transId=${transId}`,
      });
    }

    // ── 14.1 Pre-Commit Seat Reservation Integrity Guard ─────────────────────
    const hasSeats = Boolean(
      bookingData?.setSeatData?.strSeatInfo?.trim() ||
      bookingData?.addSeatData?.strSeatInfo?.trim()
    );
    const hasValidBookId = Boolean(
      (bookingData?.setSeatData?.intBookId && Number(bookingData?.setSeatData?.intBookId) !== 0) ||
      (bookingData?.addSeatData?.intBookId && Number(bookingData?.addSeatData?.intBookId) !== 0) ||
      bookingData?.addSeatData?.strBookId ||
      bookingData?.setSeatData?.strBookId
    );
    const setSeatEx = bookingData?.setSeatData?.intException;
    const hasSetSeatEx =
      setSeatEx !== undefined && setSeatEx !== null && Number(setSeatEx) !== 0;

    // A valid ticket booking requires allocated seats and a valid Vista booking reference.
    // Note: addSeatData.intException is NOT checked here because Vista returns intException: 3
    // ("Could not allocate all seats in a contiguous block") when seats are manually chosen via SetSeats.
    if (!hasSeats || !hasValidBookId || hasSetSeatEx) {
      const seatFailReason =
        bookingData?.setSeatData?.strException ||
        bookingData?.addSeatData?.strException ||
        "No valid seat reservation found in Vista. Seats could not be allocated.";
      console.error(
        `[PreCommitGuard] Transaction ${transId} has invalid/failed seat reservation (${seatFailReason}). Aborting commit and auto-refunding.`
      );

      createLog({
        transaction_id: transId,
        type: "Booking",
        step: {
          success: false,
          logType: "vistaBookingResponse",
          message: "Ticket Booking Failed - Seats not reserved in Vista",
          error: seatFailReason,
          timestamp: new Date().toISOString(),
        },
      });

      await _handleTicketFailed(
        transId,
        razorpayPaymentData,
        user,
        userId,
        { Status: "0", msg: "fail", data: seatFailReason }
      );
      await Transaction.updateOne({ initTransId: transId }, { $set: { isCommitting: false } }).catch(() => {});

      return res.status(StatusCodes.OK).json({
        status: StatusCodes.OK,
        message: "Booking failed - seats could not be confirmed. Refund initiated.",
        redirectUrl: `/transaction-failed?transId=${transId}`,
      });
    }

    // ── 15. Build Vista CommitBookingEx parameters ────────────────────────────
    const name = encodeURIComponent(
      (user.lastName ? `${user.firstName} ${user.lastName}` : user.firstName || "").trim()
    );

    const vistaBaseUrl =
      `${(process.env.VISTA_URL_BOOKING_URL || "").trim()}/CommitBookingEx` +
      `?strCinemaId=${cinemaId}` +
      `&strTransId=${transId}` +
      `&lngSessId=${sessionId}` +
      `&Name=${name}` +
      `&MobileNo=${user?.mobileNumber}`;

    // ── 16. Refresh seat reservation hold if session is older than 3 minutes
    if (sessionAgeMinutes > 3 && cinemaId && transId) {
      try {
        await continueTransService({ cinemaId, strTransId: transId });
        console.log(`[ContinueTrans] Pre-commit reservation hold refreshed for ${transId}`);
      } catch (ctErr) {
        console.warn(`[ContinueTrans] Non-fatal pre-commit refresh warning for ${transId}:`, ctErr?.message);
      }
    }

    // ── 17. Call Vista CommitBookingEx with retries, timeout protection & CW fallback
    try {
      const { response, commitError, isAlreadyCommitted, multipayment } =
        await executeVistaCommitWithDiscountFallback({
          callCommit: callVistaCommitWithRetry,
          baseUrl: vistaBaseUrl,
          finalBooking: bookingData?.finalBookingCalculation,
          addSeatData: bookingData?.addSeatData,
          foodAndBvgResponse: bookingData?.foodAndBvgResponse,
          vistaOrderUpdated: bookingData?.vistaOrderUpdated === true,
          retries: 3,
          delayMs: 1200,
        });

      console.log("VISTA commit result for", transId, ":", response?.data || commitError?.message);

      const respData = response?.data;

      if (respData?.Status == 1 || isAlreadyCommitted) {
        // ── Vista success — status: 1 ─────────────────────────────
        createLog({
          transaction_id: transId,
          type: "Booking",
          step: {
            success: true,
            logType: "vistaBookingResponse",
            response: respData || { status: "already_committed_recovered" },
            message: isAlreadyCommitted
              ? "Ticket Booked Successfully (Recovered from already committed state)"
              : "Ticket Booked Successfully",
            timestamp: new Date().toISOString(),
          },
        });

        await _handleBookingSuccess(transId, response || { data: { Status: 1, data: bookingData.addSeatData } }, user);
        await Transaction.updateOne({ initTransId: transId }, { $set: { isCommitting: false } }).catch(() => {});

        return res.status(StatusCodes.OK).json({
          status: StatusCodes.OK,
          message: "Booking confirmed",
          redirectUrl: `/confirmation-screen?transId=${transId}`,
        });
      }

      // Check if network timeout occurred - verify with Vista before failing
      const isNetworkTimeout =
        commitError?.code === "ECONNABORTED" ||
        commitError?.code === "ETIMEDOUT" ||
        commitError?.message?.includes("timeout");

      if (isNetworkTimeout) {
        console.warn(`[VistaTimeout] Network timeout occurred for ${transId}. Verifying transaction state before failing...`);
        try {
          const verifyRes = await axios.request({
            method: "get",
            url: `${vistaBaseUrl}&MultiPaymentDetails=${multipayment}`,
            timeout: 8000,
          });
          const verifyStr = JSON.stringify(verifyRes?.data || "");
          if (
            verifyRes?.data?.Status == 1 ||
            verifyStr.toLowerCase().includes("already committed") ||
            verifyStr.toLowerCase().includes("already finalised") ||
            verifyStr.toLowerCase().includes("already finalized") ||
            verifyStr.toLowerCase().includes("already booked")
          ) {
            console.log(`[VistaTimeout] Recovered booking ${transId} on verification retry!`);
            await _handleBookingSuccess(transId, verifyRes, user);
            await Transaction.updateOne({ initTransId: transId }, { $set: { isCommitting: false } }).catch(() => {});
            return res.status(StatusCodes.OK).json({
              status: StatusCodes.OK,
              message: "Booking confirmed",
              redirectUrl: `/confirmation-screen?transId=${transId}`,
            });
          }
        } catch (verifyErr) {
          console.warn(`[VistaTimeout] Verification retry error for ${transId}:`, verifyErr.message);
        }
      }

      // ── Vista returned non-success / definitive failure ─────────────────────
      createLog({
        transaction_id: transId,
        type: "Booking",
        step: {
          success: false,
          logType: "vistaBookingResponse",
          message: "Ticket Booking Failed",
          response: respData || commitError?.response?.data || commitError?.message,
          timestamp: new Date().toISOString(),
        },
      });

      console.error("Definitive Vista commit failure for", transId, ":", respData || commitError?.message);

      await _handleTicketFailed(
        transId,
        razorpayPaymentData,
        user,
        userId,
        respData || commitError?.response?.data || { error: commitError?.message }
      );
      await Transaction.updateOne({ initTransId: transId }, { $set: { isCommitting: false } }).catch(() => {});

      return res.status(StatusCodes.OK).json({
        status: StatusCodes.OK,
        message: "Booking failed",
        redirectUrl: `/transaction-failed?transId=${transId}`,
      });
    } catch (error) {
      await Transaction.updateOne({ initTransId: transId }, { $set: { isCommitting: false } }).catch(() => {});
      createLog({
        transaction_id: transId,
        type: "Booking",
        step: {
          success: false,
          logType: "vistaBookingResponse",
          message: "Ticket Booking Failed",
          error: error?.message,
          timestamp: new Date().toISOString(),
        },
      });
      console.error("Error in commit booking:", error);
      return res.status(StatusCodes.INTERNAL_SERVER_ERROR).json({
        status: StatusCodes.INTERNAL_SERVER_ERROR,
        message: error.message,
      });
    }
  } catch (error) {
    console.error("Razorpay paymentResponse error:", error);
    return res.status(StatusCodes.INTERNAL_SERVER_ERROR).json({
      status: StatusCodes.INTERNAL_SERVER_ERROR,
      message: ResponseMessage.INTERNAL_SERVER_ERROR,
    });
  }
};

// ---------------------------------------------------------------------------
// Private — booking success side-effects



export const _handleBookingSuccess = async (strTransId, vistaResponse, user) => {
  const tx = await Transaction.findOne(
    { initTransId: strTransId },
    { addSeatData: 1, finalBookingCalculation: 1 }
  );
  const commitData = formatCommitBookingData(vistaResponse?.data?.data, tx);

  const updateSet = {
    commitBookingData: commitData,
    status: 1,
    commitStatus: true,
    discountCouponStatus: true,
    finalPrice: tx?.finalBookingCalculation?.finalAmount,
    isCommitting: false,
  };

  const ticketCart = tx?.finalBookingCalculation?.ticketCart;
  if (ticketCart && Number(ticketCart.discountAmount) > 0 && ticketCart.total !== undefined) {
    updateSet["addSeatData.curTicketsTotal"] = String(ticketCart.total);
    updateSet["addSeatData.curTicketsTax1"] = String(ticketCart.cgst);
    updateSet["addSeatData.curTicketsTax2"] = String(ticketCart.sgst);
    updateSet["addSeatData.grossTicketsTotal"] = String(commitData.grossTicketsTotal || ticketCart.ticketTotal || "");
    updateSet["addSeatData.discountAmount"] = ticketCart.discountAmount;
    if (commitData.curTotal !== undefined) {
      updateSet["addSeatData.curTotal"] = String(commitData.curTotal);
    }
  }

  await Transaction.findOneAndUpdate(
    { initTransId: strTransId },
    {
      $set: updateSet,
      $push: { logs: { ticketBooked: new Date() } },
    }
  ).sort({ createdAt: -1 });

  const bookingDetails = await Transaction.findOne(
    { initTransId: strTransId },
    { addSeatData: 0, paymentResponse: 0, setSeatData: 0 }
  )
    .populate({ path: "cinemaId", select: ["cinemaName"] })
    .populate({ path: "movieId", select: ["name"] })
    .populate({ path: "showId", select: ["sessionRealShow", "screenName"] })
    .populate({ path: "couponId" })
    .sort({ createdAt: -1 });

  // Expire single-use / capped coupons once overall usage limit is reached
  if (Array.isArray(bookingDetails?.couponId) && bookingDetails.couponId.length > 0) {
    for (const couponDoc of bookingDetails.couponId) {
      if (couponDoc?.couponCodeOverAllUsage > 0) {
        const usedCount = await Transaction.countDocuments({
          deletedStatus: 0,
          status: 1,
          couponId: couponDoc._id,
        });
        if (usedCount >= couponDoc.couponCodeOverAllUsage) {
          await Coupon.updateOne({ _id: couponDoc._id }, { $set: { isActive: false } }).catch(() => {});
        }
      }
    }
  }

  const smsUrl = `${process.env.M_TICKET_URL}/${strTransId}`;
  const movieDate = moment(bookingDetails?.showId?.sessionRealShow)
    .utcOffset("+05:30")
    .format("DD-MM-YYYY");
  const message =
    `Your ticket is booked for ${bookingDetails?.movieId?.name} movie on ${movieDate}. ` +
    `Here is your ticket for quick reference: ${smsUrl} VCS industries limited`;

      if (bookingDetails.paymentsStatus === true && bookingDetails.commitStatus === true) {
        try {
          await processOrderAttribution(strTransId);
        } catch (attributionErr) {
          console.error("Attribution error in ticketBooked:", attributionErr);
        }
        if (process.env.SENDING_WHATSAPP_WEBHOOK_API == "true") {
          try {
            await sendToWebhookApi(strTransId);
          } catch (error) {
            console.error("Webhook error in ticketBooked:", error);
          }
        }
      }

  if (user?.email) {
    await bookingSuccess({ email: user.email, url: smsUrl, message }).catch(console.error);
  }
  if (user?.mobileNumber) {
    await smsSend2Digital(
      message,
      `+91${user.mobileNumber}`,
      process.env.SEND2DIGITAL_TICKET_BOOKING_CONTENTID
    ).catch(console.error);

    try {
      await sendPopcornOfferSMSIfEligible(bookingDetails, user);
    } catch (popcornError) {
      console.error("Error sending popcorn offer SMS:", popcornError);
    }
  }

  await new CCAvenueSMSMail({
    email: user.email,
    mobileNumber: user.mobileNumber,
    initTransId: strTransId,
  })
    .save()
    .catch(console.error);

  const title = "Ticket Booking Confirmation";
  const description = "Thank you for booking with The Connplex Smart Theatre!";
  const notificationData = await Notification.create({
    userId: user._id,
    notificationType: "User",
    title,
    text: description,
  }).catch(console.error);

  if (notificationData) {
    userNotification(user._id, title, description, notificationData._id);
  }

  // Redeem reward coins — only after booking confirmed (status=1)
  if (bookingDetails?.finalBookingCalculation?.rewardCoinsRedeemed > 0) {
    processCoinRedemption({
      userId: bookingDetails.userId,
      coinsToRedeem: bookingDetails.finalBookingCalculation.rewardCoinsRedeemed,
      transactionId: bookingDetails._id,
    }).catch((e) => {
      console.error("processCoinRedemption error:", e);
      createLog({
        transaction_id: strTransId,
        type: "Booking",
        step: {
          success: false,
          logType: "coinRedemption",
          message: "Coin redemption failed after booking confirmation",
          error: e.message,
          timestamp: new Date().toISOString(),
        },
      });
    });
  }
};

// ---------------------------------------------------------------------------
// Private — ticket-failure side-effects

export const _handleTicketFailed = async (
  strTransId,
  razorpayPaymentData,
  user,
  userId,
  vistaErrorResponse
) => {
  // CRITICAL GUARD: Never issue a refund if the transaction was already successfully committed!
  const currentTx = await Transaction.findOne({ initTransId: strTransId }, { status: 1, commitStatus: 1 }).lean();
  if (currentTx && (currentTx.status === 1 || currentTx.commitStatus === true)) {
    console.warn(`[Guard] Blocked refund in _handleTicketFailed: Transaction ${strTransId} is already confirmed (status: 1).`);
    return;
  }

  const shouldRefund = process.env.VISTA_TICKET_REFUND !== "false";
  let paymentId =
    razorpayPaymentData?.razorpay_payment_id ||
    razorpayPaymentData?.id ||
    razorpayPaymentData?.paymentResponse?.razorpay_payment_id ||
    razorpayPaymentData?.paymentResponse?.id;

  let refundAmount =
    Number(razorpayPaymentData?.amount) ||
    Number(razorpayPaymentData?.finalAmount) ||
    Number(razorpayPaymentData?.paymentResponse?.amount) ||
    0;

  // Fallback to database transaction document if paymentId or refundAmount is missing
  if (!paymentId || refundAmount <= 0) {
    const dbTx = await Transaction.findOne(
      { initTransId: strTransId },
      { paymentResponse: 1, finalBookingCalculation: 1, razorpayPaymentId: 1 }
    ).lean();
    if (!paymentId) {
      paymentId =
        dbTx?.paymentResponse?.razorpay_payment_id ||
        dbTx?.paymentResponse?.id ||
        dbTx?.razorpayPaymentId;
    }
    if (refundAmount <= 0) {
      refundAmount =
        Number(dbTx?.paymentResponse?.amount) ||
        Number(dbTx?.finalBookingCalculation?.finalAmount) ||
        0;
    }
  }

  if (shouldRefund && paymentId && refundAmount > 0) {
    console.log(`[AutoRefund] Initiating auto-refund of ₹${refundAmount} for failed booking ${strTransId}`);
    await refundRazorpay(
      paymentId,
      refundAmount,
      strTransId
    ).catch((err) => console.error("Auto-refund failed in _handleTicketFailed:", err?.message));
  }

  const updated = await Transaction.findOneAndUpdate(
    { initTransId: strTransId },
    {
      $set: {
        commitBookingData: null,
        userId,
        commitStatus: false,
        vistaErrorResponse,
        isCommitting: false,
      },
      $push: { logs: { ticketFailed: new Date() } },
    },
    { new: true }
  ).sort({ createdAt: -1 });

  const bookingId = updated?.addSeatData?.strBookId;

  if (user?.email) {
    await BookingFailed({
      email: user.email,
      bookingId,
      transId: strTransId,
    }).catch(console.error);
  }
};


// Private — payment-failure side-effects
export const _handlePaymentFailedDb = async (strTransId, paymentData, userId, targetStatus = 5) => {
  // CRITICAL GUARD: Never overwrite an already booked transaction!
  const existingTx = await Transaction.findOne({ initTransId: strTransId });
  if (existingTx && (existingTx.status === 1 || existingTx.commitStatus === true)) {
    console.warn(`[Guard] Blocked attempt to mark successfully booked transaction ${strTransId} as failed.`);
    return existingTx;
  }

  const existingSub = await SubscriptionTransaction.findOne({ initTransId: strTransId });
  if (existingSub && (existingSub.status === 1 || existingSub.paymentsStatus === true)) {
    console.warn(`[Guard] Blocked attempt to mark successfully activated subscription ${strTransId} as failed.`);
    return existingSub;
  }

  const isAbandoned = targetStatus === 2 || 
                      paymentData?.order_status === "cancelled" || 
                      paymentData?.order_status === "user_cancelled" || 
                      paymentData?.order_status === "Abandoned" ||
                      paymentData?.order_status === "Aborted" ||
                      paymentData?.order_status === "aborted" ||
                      paymentData?.isTestAttempt;

  const finalStatus = isAbandoned ? 2 : targetStatus;
  const logPush = isAbandoned ? { userCancelled: new Date() } : { paymentFailed: new Date() };

  const update = {
    $set: {
      paymentResponse: paymentData,
      paymentsStatus: false,
      userId,
      status: finalStatus,
      isCommitting: false,
    },
    $push: { logs: logPush },
  };

  let updated = await SubscriptionTransaction.findOneAndUpdate(
    { initTransId: strTransId, status: { $ne: 1 } },
    update,
    { new: true }
  ).sort({ createdAt: -1 });

  if (!updated) {
    updated = await Transaction.findOneAndUpdate(
      { initTransId: strTransId, status: { $ne: 1 }, commitStatus: { $ne: true } },
      update,
      { new: true }
    ).sort({ createdAt: -1 });
  }

  return updated;
};

// ---------------------------------------------------------------------------
// Private — failure notifications (email + SMS)
// Not sent for Aborted status (user cancelled without attempting payment)
// ---------------------------------------------------------------------------

const _sendFailureNotifications = async (user, strTransId, orderStatus) => {
  if (orderStatus === "Aborted") return;

  if (user?.email) {
    await BookingFailed({ email: user.email, transId: strTransId }).catch(console.error);
  }

  if (user?.mobileNumber) {
    await smsSend2Digital(
      "Due to some technical error your transaction has failed, Sorry for inconvenience. VCS industries limited",
      `+91${user.mobileNumber}`,
      process.env.SEND2DIGITAL_FAILED_TRANSACTION_CONTENTID
    ).catch(console.error);
  }
};

// ---------------------------------------------------------------------------
// Welcome gift check
// Grants a welcome gift if user hits the ticket threshold (GeneralSetting)
//
// DB writes (only if threshold met and no gift exists):
//   SubscriptionWelcomeGift  new record with type: "ticket", collectBeforeDate: +30 days
// ---------------------------------------------------------------------------

export const checkAndGrantWelcomeGift = async (userId) => {
  try {
    if (!userId) return;

    const existingGift = await SubscriptionWelcomeGift.findOne({
      userId,
      type: "ticket",
    });
    if (existingGift) return;

    const setting = await GeneralSetting.findOne();
    if (!setting?.isWelcomeGift) return;

    const ticketRequired = setting.ticketsRequired ?? 1;
    const count = await Transaction.countDocuments({
      userId,
      paymentResponse: { $ne: null },
    });

    if (count >= ticketRequired) {
      const currentDate = moment().tz("Asia/Kolkata").startOf("day");
      const collectBeforeDate = moment(currentDate).add(30, "days").endOf("day");
      await new SubscriptionWelcomeGift({
        userId: new mongoose.Types.ObjectId(userId),
        collectBeforeDate,
        type: "ticket",
      }).save();
      console.log("Welcome gift granted for userId:", userId);
    }
  } catch (error) {
    console.error("Error in checkAndGrantWelcomeGift:", error);
  }
};

// ---------------------------------------------------------------------------
// Subscription payment — verify Razorpay payment & activate membership
// ---------------------------------------------------------------------------


export const subscriptionPaymentResponse = async (req, res) => {
  try {
    const {
      razorpay_payment_id,
      razorpay_order_id,
      razorpay_signature,
      transId,
      userId,
      subscriptionId,
      couponCode,
      totalDiscount,
      paymentStatus,
      amount,
    } = req.body;

    const user = await User.findById(userId);

    // ── Payment failed / cancelled ────────────────────────────────────────────
    //   DB → SubscriptionTransaction  status: 5, paymentsStatus: false
    // ─────────────────────────────────────────────────────────────────────────
    if (paymentStatus !== "success") {
      await SubscriptionTransaction.findOneAndUpdate(
        { initTransId: transId },
        {
          $set: {
            paymentResponse: { order_status: paymentStatus },
            paymentsStatus: false,
            userId,
            subscriptionId,
            status: 5,
          },
        }
      );

      if (user?.mobileNumber) {
        await smsSend2Digital(
          "Due to some technical error your transaction has failed, Sorry for inconvenience. VCS industries limited",
          `+91${user.mobileNumber}`,
          process.env.SEND2DIGITAL_FAILED_TRANSACTION_CONTENTID
        ).catch(console.error);
      }

      return res.status(StatusCodes.OK).json({
        status: StatusCodes.OK,
        message: "Payment failed",
        redirectUrl: `/membership-failed?transId=${transId}`,
      });
    }

    // ── Verify HMAC signature ─────────────────────────────────────────────────
    const isValid = verifyPaymentSignature(
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature
    );

    if (!isValid) {
      return res.status(StatusCodes.BAD_REQUEST).json({
        status: StatusCodes.BAD_REQUEST,
        message: "Payment verification failed",
        redirectUrl: `/membership-failed?transId=${transId}`,
      });
    }

    // ── Activate subscription ─────────────────────────────────────────────────
    const SubscriptionData = await SubscriptionTransaction.findOne(
      { initTransId: transId },
      { subscriptionId: true }
    );

    if (!SubscriptionData) {
      return res.status(StatusCodes.NOT_FOUND).json({
        status: StatusCodes.NOT_FOUND,
        message: "Subscription transaction not found",
        redirectUrl: `/membership-failed?transId=${transId}`,
      });
    }

    // Convert Piasa to Rupees for storage (e.g. ₹1 → 100)
    const amountInRupees = amount / 100;

    let fetchedPaymentSub = {};
    try {
      fetchedPaymentSub = await razorpayInstance.payments.fetch(razorpay_payment_id);
    } catch (e) {
      console.error("payments.fetch error (subscription):", e.message);
    }

    const razorpayPaymentData = {
      ...fetchedPaymentSub,
      razorpay_payment_id,
      razorpay_order_id,
      razorpay_signature,
      order_status: "Success",
      amount: amountInRupees,
    };

    // ── DB → SubscriptionTransaction  status: 1 ───────────────────────────────
    const updateData = {
      paymentResponse: razorpayPaymentData,
      paymentsStatus: true,
      userId,
      subscriptionId: SubscriptionData.subscriptionId,
      status: 1,
    };

    if (couponCode && totalDiscount) {
      updateData.coupon = { couponCode, couponDiscount: totalDiscount };
    }

    await SubscriptionTransaction.findOneAndUpdate(
      { initTransId: transId },
      { $set: updateData }
    );

    // ── Activate membership ───────────────────────────────────────────────────
    await activateSubscriptionMembership({
      userId,
      transId,
      subscriptionId: SubscriptionData.subscriptionId,
    });

    return res.status(StatusCodes.OK).json({
      status: StatusCodes.OK,
      message: "Subscription activated successfully",
      redirectUrl: `/membership-success?transId=${transId}`,
    });
  } catch (error) {
    console.error("Razorpay subscriptionPaymentResponse error:", error);
    return res.status(StatusCodes.INTERNAL_SERVER_ERROR).json({
      status: StatusCodes.INTERNAL_SERVER_ERROR,
      message: ResponseMessage.INTERNAL_SERVER_ERROR,
    });
  }
};

// ---------------------------------------------------------------------------
// Shared — activate subscription membership
// ---------------------------------------------------------------------------

export const activateSubscriptionMembership = async ({ userId, transId, subscriptionId }) => {
  const oldSubscribeMember = await SubscriberMembership.findOne({
    userId,
    deletedStatus: 0,
  }).sort({ createdAt: -1 });

  let previousPlanName = null;
  let newPlanName = null;

  if (oldSubscribeMember) {
    const previousPlan = await Subscription.findOne({
      _id: oldSubscribeMember.subscriptionId,
      deletedStatus: 0,
    });
    const newPlan = await Subscription.findOne({ _id: subscriptionId, deletedStatus: 0 });
    previousPlanName = previousPlan?.title ?? null;
    newPlanName = newPlan?.title ?? null;
  }

  const newUpgradePlan = !previousPlanName
    ? `Subscribed to ${newPlanName}`
    : `Upgraded from ${previousPlanName} to ${newPlanName}`;

  const subscriptionDetails = await Subscription.findOne({ _id: subscriptionId });

  const startDate = moment().tz("Asia/Kolkata").startOf("day");
  const endDate = moment(startDate)
    .add(subscriptionDetails.membershipDuration, "days")
    .endOf("day");

  const subData = {
    userId,
    initTransId: transId,
    subscriptionId,
    isActive: true,
    subscriptionDetails: {
      discountOfFAndB: subscriptionDetails.discountOfFAndB,
      discountOnTicket: subscriptionDetails.discountOnTicket,
      discountOnEcommerce: subscriptionDetails.discountOnEcommerce,
      discountOfFAndBUpTo: subscriptionDetails.discountOfFAndBUpTo,
      discountOnTicketUpTo: subscriptionDetails.discountOnTicketUpTo,
      discountOnEcommerceUpTo: subscriptionDetails.discountOnEcommerceUpTo,
      freeTicket: subscriptionDetails.freeTicket,
      priorityBooking: subscriptionDetails.priorityBooking,
      accessToExclusiveScreening: subscriptionDetails.accessToExclusiveScreening,
      guestPasses: subscriptionDetails.guestPasses,
      specialEventAccess: subscriptionDetails.specialEventAccess,
      earlyAccessToTickets: subscriptionDetails.earlyAccessToTickets,
      support: subscriptionDetails.support,
      coins: subscriptionDetails.coins,
      welcomeGift: subscriptionDetails.welcomeGift,
      price: subscriptionDetails.price,
      discountedPrice: subscriptionDetails.discountedPrice,
      isDiscounted: subscriptionDetails.isDiscounted,
      membershipDuration: subscriptionDetails.membershipDuration,
    },
    subscriptionStartDate: startDate.format("YYYY-MM-DD HH:mm:ss"),
    subscriptionEndDate: endDate.format("YYYY-MM-DD HH:mm:ss"),
    upgradePlan: !!oldSubscribeMember,
    upgradePlanDate: oldSubscribeMember ? Date.now() : null,
    upgradePretoPost: oldSubscribeMember ? newUpgradePlan : null,
  };

  await SubscriberMembership.updateMany(
    { userId, isActive: true },
    { $set: { isActive: false } }
  );

  const subscriptionMembership = await SubscriptionMembership.findOneAndUpdate(
    {
      userId: subData.userId,
      subscriptionId: subData.subscriptionId,
      isActive: true,
    },
    { $set: subData },
    { upsert: true, new: true }
  );

  if (
    subData.subscriptionDetails?.welcomeGift === "Yes" &&
    subscriptionMembership?._id
  ) {
    const currentDate = moment().tz("Asia/Kolkata").startOf("day");
    const collectBeforeDate = moment(currentDate).add(30, "days").endOf("day");
    await new SubscriptionWelcomeGift({
      userId: new mongoose.Types.ObjectId(subData.userId),
      subscriptionMembershipId: new mongoose.Types.ObjectId(subscriptionMembership._id),
      collectBeforeDate,
    }).save();
  }
};

// ---------------------------------------------------------------------------
// Ticket booking — complete directly when finalAmount == 0
// (full discounts / reward points cover the entire booking cost)
// Mirrors ccavEncResponseDirectly in CcavenueService.js
// ---------------------------------------------------------------------------

export const razorpayBookDirectly = async (res, userId, transId, cinemaId, sessionId) => {
  try {
    const user = await User.findById(userId);
    if (!user) {
      return res.status(StatusCodes.NOT_FOUND).json({
        status: StatusCodes.NOT_FOUND,
        message: "User not found",
        redirectUrl: `/transaction-failed?transId=${transId}`,
      });
    }

    const bookingData = await Transaction.findOne(
      { initTransId: transId },
      {
        createdAt: true,
        paymentResponse: true,
        finalBookingCalculation: true,
        addSeatData: true,
        setSeatData: true,
        foodAndBvgResponse: true,
        vistaOrderUpdated: true,
      }
    ).sort({ createdAt: -1 });

    if (!bookingData) {
      return res.status(StatusCodes.NOT_FOUND).json({
        status: StatusCodes.NOT_FOUND,
        message: "Booking data not found",
        redirectUrl: `/transaction-failed?transId=${transId}`,
      });
    }

    // Collect coupon IDs
    let couponIds = [];
    bookingData.finalBookingCalculation?.ticketCart?.coupons?.forEach((c) => couponIds.push(c._id));
    bookingData.finalBookingCalculation?.foodCart?.coupons?.forEach((c) => couponIds.push(c._id));

    const bookingStartTime = moment().format("HH:mm:ss");
    const bookingEndTime = moment(bookingData.createdAt).add(10, "minutes").format("HH:mm:ss");

    const zeroPaymentData = {
      order_status: "Success",
      payment_mode: "Discount",
      amount: 0,
    };

    // Mark transaction as paid
    await Transaction.findOneAndUpdate(
      { initTransId: transId },
      {
        $set: {
          paymentResponse: zeroPaymentData,
          paymentsStatus: true,
          userId,
          couponId: couponIds,
          status: 4,
          discountCouponStatus: true,
          finalPrice: bookingData.finalBookingCalculation?.finalAmount,
        },
        $push: { logs: { paymentSuccess: new Date() } },
      }
    ).sort({ createdAt: -1 });

    // Earn reward coins (fire-and-forget)
    calculateAndSaveCoins(transId);

    if (bookingStartTime >= bookingEndTime) {
      await _handleTicketFailed(transId, zeroPaymentData, user, userId, null);
      return res.status(StatusCodes.OK).json({
        status: StatusCodes.OK,
        message: "Booking session expired",
        redirectUrl: `/transaction-failed?transId=${transId}`,
      });
    }

    await checkAndGrantWelcomeGift(userId);

    // ── Pre-Commit Seat Reservation Integrity Guard ─────────────────────
    const directHasSeats = Boolean(
      bookingData?.setSeatData?.strSeatInfo?.trim() ||
      bookingData?.addSeatData?.strSeatInfo?.trim()
    );
    const directHasValidBookId = Boolean(
      (bookingData?.setSeatData?.intBookId && Number(bookingData?.setSeatData?.intBookId) !== 0) ||
      (bookingData?.addSeatData?.intBookId && Number(bookingData?.addSeatData?.intBookId) !== 0) ||
      bookingData?.addSeatData?.strBookId ||
      bookingData?.setSeatData?.strBookId
    );
    const directSetSeatEx = bookingData?.setSeatData?.intException;
    const directHasSetSeatEx =
      directSetSeatEx !== undefined && directSetSeatEx !== null && Number(directSetSeatEx) !== 0;

    if (!directHasSeats || !directHasValidBookId || directHasSetSeatEx) {
      const seatFailReason =
        bookingData?.setSeatData?.strException ||
        bookingData?.addSeatData?.strException ||
        "No valid seat reservation found in Vista. Seats could not be allocated.";
      console.error(
        `[PreCommitGuard Direct] Transaction ${transId} has invalid/failed seat reservation (${seatFailReason}). Aborting commit.`
      );

      createLog({
        transaction_id: transId,
        type: "Booking",
        step: {
          success: false,
          logType: "vistaBookingResponse",
          message: "Ticket Booking Failed - Seats not reserved in Vista",
          error: seatFailReason,
          timestamp: new Date().toISOString(),
        },
      });

      await _handleTicketFailed(
        transId,
        zeroPaymentData,
        user,
        userId,
        { Status: "0", msg: "fail", data: seatFailReason }
      );
      return res.status(StatusCodes.OK).json({
        status: StatusCodes.OK,
        message: "Booking failed - seats unavailable. Refund initiated.",
        redirectUrl: `/transaction-failed?transId=${transId}`,
      });
    }

    if (process.env.VISTA_TICKET_BOOKING !== "true") {
      return res.status(StatusCodes.OK).json({
        status: StatusCodes.OK,
        message: "Booking confirmed",
        redirectUrl: `/confirmation-screen?transId=${transId}`,
      });
    }

    // Vista CommitBookingEx
    const name = user.lastName ? `${user.firstName} ${user.lastName}` : user.firstName;
    const vistaBaseUrl =
      `${process.env.VISTA_URL_BOOKING_URL}/CommitBookingEx` +
      `?strCinemaId=${cinemaId}` +
      `&strTransId=${transId}` +
      `&lngSessId=${sessionId}` +
      `&Name=${name}` +
      `&MobileNo=${user?.mobileNumber}`;

    try {
      const { response, commitError, isAlreadyCommitted } =
        await executeVistaCommitWithDiscountFallback({
          callCommit: callVistaCommitWithRetry,
          baseUrl: vistaBaseUrl,
          finalBooking: bookingData?.finalBookingCalculation,
          addSeatData: bookingData?.addSeatData,
          foodAndBvgResponse: bookingData?.foodAndBvgResponse,
          vistaOrderUpdated: bookingData?.vistaOrderUpdated === true,
          retries: 3,
          delayMs: 1000,
        });

      const respData = response?.data;

      if (respData?.Status == 1 || isAlreadyCommitted) {
        await _handleBookingSuccess(transId, response || { data: { Status: 1, data: bookingData.addSeatData } }, user);
        return res.status(StatusCodes.OK).json({
          status: StatusCodes.OK,
          message: "Booking confirmed",
          redirectUrl: `/confirmation-screen?transId=${transId}`,
        });
      } else {
        await _handleTicketFailed(
          transId,
          zeroPaymentData,
          user,
          userId,
          respData || commitError?.response?.data || { error: commitError?.message }
        );
        return res.status(StatusCodes.OK).json({
          status: StatusCodes.OK,
          message: "Booking failed",
          redirectUrl: `/transaction-failed?transId=${transId}`,
        });
      }
    } catch (error) {
      console.error("Error in razorpayBookDirectly commit:", error);
      return res.status(StatusCodes.INTERNAL_SERVER_ERROR).json({
        status: StatusCodes.INTERNAL_SERVER_ERROR,
        message: error.message,
      });
    }
  } catch (error) {
    console.error("razorpayBookDirectly error:", error);
    return res.status(StatusCodes.INTERNAL_SERVER_ERROR).json({
      status: StatusCodes.INTERNAL_SERVER_ERROR,
      message: ResponseMessage.INTERNAL_SERVER_ERROR,
    });
  }
};

// ---------------------------------------------------------------------------
// Free subscription — activate directly (amount = 0, no Razorpay order needed)
// ---------------------------------------------------------------------------

export const buySubscriptionMembershipDirectly = async (res, data) => {
  const { userId, subscriptionId, couponCode, amount, totalDiscount } = data;
  try {
    const transId = uuidv4();

    await SubscriptionTransaction.create({
      userId,
      subscriptionId,
      initTransId: transId,
      paymentFrom: "razorpay",
      paymentResponse: {
        order_id: transId,
        order_status: "Success",
        payment_mode: "Voucher",
        amount,
      },
      paymentsStatus: true,
      status: 1,
      coupon: {
        couponCode: couponCode || "",
        totalDiscount: totalDiscount || "0",
      },
    });

    await activateSubscriptionMembership({ userId, transId, subscriptionId });

    return res.status(StatusCodes.OK).json({
      status: StatusCodes.OK,
      message: "Subscription activated successfully",
      redirectUrl: `/membership-success?transId=${transId}`,
    });
  } catch (error) {
    return res.status(StatusCodes.INTERNAL_SERVER_ERROR).json({
      status: StatusCodes.INTERNAL_SERVER_ERROR,
      message: ResponseMessage.INTERNAL_SERVER_ERROR,
      data: [error.message],
    });
  }
};

// ---------------------------------------------------------------------------
// Razorpay webhook (optional — for async payment event verification)
// Register URL in Razorpay Dashboard → Webhooks
// Required env: RAZORPAY_WEBHOOK_SECRET
// ---------------------------------------------------------------------------

export const razorpayWebhook = async (req, res) => {
  try {
    const signature = req.headers["x-razorpay-signature"];
    const rawBody = JSON.stringify(req.body);

    if (!verifyWebhookSignature(rawBody, signature)) {
      return res.status(400).json({ message: "Invalid webhook signature" });
    }

    const event = req.body.event;
    const payload = req.body.payload?.payment?.entity;

    if (event === "payment.captured" && payload) {
      const notes = payload.notes || {};
      const transId = notes.transId;
      if (transId) {
        await Transaction.findOneAndUpdate(
          { initTransId: transId },
          { $set: { "paymentResponse.webhook_captured": true } }
        );

        // Immediately trigger background commit so users who close the app after UPI payment
        // don't wait 5-10 minutes for cron (after Vista's temp reservation expires!).
        setImmediate(async () => {
          try {
            const existing = await Transaction.findOne({ initTransId: transId }).lean();
            if (!existing || existing.status === 1 || existing.status === 3 || existing.commitStatus === true) return;
            const userId = notes.userId || String(existing.userId || "");
            const cinemaId = notes.cinemaId;
            const sessionId = notes.sessionId;
            if (!userId || !cinemaId || !sessionId) return;

            const lock = await Transaction.findOneAndUpdate(
              {
                initTransId: transId,
                status: { $nin: [1, 3] },
                commitStatus: { $ne: true },
                $or: [
                  { isCommitting: { $ne: true } },
                  { commitLockAcquiredAt: { $lt: new Date(Date.now() - 35000) } },
                ],
              },
              { $set: { isCommitting: true, commitLockAcquiredAt: new Date() } },
              { new: true }
            );
            if (!lock) return;

            const user = await User.findById(userId).catch(() => null);
            if (!user) {
              await Transaction.updateOne({ initTransId: transId }, { $set: { isCommitting: false } }).catch(() => {});
              return;
            }

            const paymentData = {
              razorpay_payment_id: payload.id,
              razorpay_order_id: payload.order_id,
              order_status: "Success",
              amount: existing.finalBookingCalculation?.finalAmount,
              method: payload.method,
              bank: payload.bank,
              wallet: payload.wallet,
              vpa: payload.vpa,
              email: payload.email,
              contact: payload.contact,
              fee: payload.fee,
              tax: payload.tax,
              webhook_captured: true,
            };

            await Transaction.updateOne(
              { initTransId: transId },
              {
                $set: { paymentResponse: paymentData, paymentsStatus: true, userId, status: 4 },
                $push: { logs: { paymentSuccess: new Date() } },
              }
            );

            if (process.env.VISTA_TICKET_BOOKING !== "true") {
              await Transaction.updateOne({ initTransId: transId }, { $set: { isCommitting: false } }).catch(() => {});
              return;
            }

            await checkAndGrantWelcomeGift(userId);
            const name = encodeURIComponent(
              (user.lastName ? `${user.firstName} ${user.lastName}` : user.firstName || "").trim()
            );
            const vistaBaseUrl =
              `${(process.env.VISTA_URL_BOOKING_URL || "").trim()}/CommitBookingEx` +
              `?strCinemaId=${cinemaId}` +
              `&strTransId=${transId}` +
              `&lngSessId=${sessionId}` +
              `&Name=${name}` +
              `&MobileNo=${user.mobileNumber}`;

            const { response, commitError, isAlreadyCommitted } =
              await executeVistaCommitWithDiscountFallback({
                callCommit: callVistaCommitWithRetry,
                baseUrl: vistaBaseUrl,
                finalBooking: existing.finalBookingCalculation,
                addSeatData: existing.addSeatData,
                foodAndBvgResponse: existing.foodAndBvgResponse,
                vistaOrderUpdated: existing.vistaOrderUpdated === true,
                retries: 2,
                delayMs: 1000,
              });

            if (response?.data?.Status == 1 || isAlreadyCommitted) {
              createLog({
                transaction_id: transId,
                type: "Booking",
                step: {
                  success: true,
                  logType: "vistaBookingResponse",
                  message: "Ticket Booked Successfully (webhook immediate commit)",
                  response: response?.data,
                  timestamp: new Date().toISOString(),
                },
              });
              await _handleBookingSuccess(transId, response || { data: { Status: 1, data: existing.addSeatData } }, user);
            } else {
              createLog({
                transaction_id: transId,
                type: "Booking",
                step: {
                  success: false,
                  logType: "vistaBookingResponse",
                  message: "Ticket Booking Failed (webhook commit)",
                  response: response?.data || commitError?.message,
                  timestamp: new Date().toISOString(),
                },
              });
              await _handleTicketFailed(
                transId,
                paymentData,
                user,
                userId,
                response?.data || commitError?.response?.data || { error: commitError?.message }
              );
            }
            await Transaction.updateOne({ initTransId: transId }, { $set: { isCommitting: false } }).catch(() => {});
          } catch (whErr) {
            console.error("[RazorpayWebhook] Background commit error:", whErr?.message);
            await Transaction.updateOne({ initTransId: transId }, { $set: { isCommitting: false } }).catch(() => {});
          }
        });
      }
    }

    return res.status(200).json({ status: "ok" });
  } catch (error) {
    console.error("Razorpay webhook error:", error);
    return res.status(500).json({ message: "Internal server error" });
  }
};
