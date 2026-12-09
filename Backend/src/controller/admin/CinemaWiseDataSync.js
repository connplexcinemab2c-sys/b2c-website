import Cinema from "../../models/Cinema.js";
import Price from "../../models/Price.js";
import PricePackage from "../../models/PricePackage.js";
import dotenv from "dotenv";
import ResponseMessage from "../../utils/ResponseMessage.js";
import { StatusCodes } from "http-status-codes";
import axios from "axios";
import Shows from "../../models/Shows.js";
import Movies from "../../models/Movies.js";
import Items from "../../models/Items.js";
import TodayShow from "../../models/TodayShow.js";
import Logs from "../../models/Logs.js";
import cacheHelper from "../../utils/cacheHelper.js";
import cacheKeys from "../../utils/cacheKeys.js";
import { createVistaLog } from "../../services/CommanService.js";
import {
  applyInheritedMovieMetadata,
  buildMappedMovieTemplateMap,
  getFilmSuffix,
} from "../../utils/movieMetadataSync.js";

dotenv.config();
const config = {
  method: "get",
  maxBodyLength: Infinity,
  url: `${process.env.VISTA_URL}/api.asmx/GetAllDetails?test=string`,
  headers: {},
  timeout: 90000,
};
const itemConfig = {
  method: "get",
  maxBodyLength: Infinity,
  url: `${process.env.VISTA_URL}/api.asmx/GetAllItems?test=string`,
  headers: {},
  timeout: 90000,
};

//#region movie sync cinema wise
export const movieSync = async (strCinemaId, preFetchedData = null, cinemaMap = null) => {
  try {
    let resArray;
    if (preFetchedData) {
      resArray = preFetchedData.data?.data?.Fillmlist;
    } else {
      const response = await axios.request(config);
      resArray = response.data?.data?.Fillmlist;
    }

    if (resArray && resArray.length) {
      const selectedMovie = resArray.filter((movie) => {
        let cinemaId = (movie.Film_strCode || "").slice(0, 4);
        return cinemaId == strCinemaId;
      });

      // Fetch existing movies for this cinema and mapped templates for same film suffix
      const [existingMovies, templateMap] = await Promise.all([
        Movies.find({ cinemaId: strCinemaId }),
        buildMappedMovieTemplateMap(selectedMovie.map((m) => m.Film_strCode)),
      ]);
      const existingMovieMap = new Map(existingMovies.map(m => [m.filmCode, m]));

      const bulkOps = [];
      const movieResultMap = new Map();
      existingMovies.forEach(m => {
        if (m.filmCode) {
          movieResultMap.set(m.filmCode.trim().toUpperCase(), m._id);
        }
      });

      for (let i = 0; i < selectedMovie.length; i++) {
        const ele = selectedMovie[i];
        const filmCode = ele.Film_strCode;
        const cinemaId = filmCode.slice(0, 4);
        
        let cinema = null;
        if (cinemaMap) {
          cinema = cinemaMap.get(cinemaId);
        } else {
          cinema = await Cinema.findOne({ cinemaId });
        }

        const exist = existingMovieMap.get(filmCode);
        const mappedTemplate = templateMap.get(getFilmSuffix(filmCode));
        
        // Parsing logic
        const regex = /\(([^)]+)\)/;
        const regexForCast = /^CAST\s*:\s*(.*?)(?:,\s*$|$)/i;
        const castMatch = (ele.Film_strDescription || "").match(regexForCast);
        let castMembersString = (castMatch && castMatch.length >= 2) ? castMatch[1].trim() : "";
        
        const match = regex.exec(ele.Film_strTitle || "");
        let languages = (match && match.length >= 2) ? match[1] : null;
        
        const openingDateMatch = (ele.Film_dtmOpeningDate || "").match(/\d+/);
        const openingDate = openingDateMatch ? new Date(parseInt(openingDateMatch[0], 10)) : new Date();

        if (exist) {
          const updateFields = applyInheritedMovieMetadata(
            {
              name: ele.Film_strTitle,
              signText: ele.Film_strSignText,
              shortName: ele.Film_strShortName,
              censorRating: ele.Film_strCensor,
              description: ele.Film_strDescription,
              filmDescriptionLong: ele.Film_strDescriptionLong,
              filmOpeningDate: openingDate,
              duration: ele.Film_intDuration,
              languages: languages,
              filmStatus: ele.Film_strStatus,
              filmUpcomingFlag: ele.Film_strUpcomingFlag,
              filmFeatureFlag: ele.Film_strFeatureFlag,
              filmNowShowingFlag: ele.Film_strNowShowingFlag,
              cinemaObjectId: cinema ? cinema._id : null,
            },
            exist,
            mappedTemplate
          );
          bulkOps.push({
            updateOne: {
              filter: { _id: exist._id },
              update: {
                $set: updateFields,
              },
            },
          });
        } else {
          const newMovieData = applyInheritedMovieMetadata(
            {
              cinemaId,
              cinemaObjectId: cinema ? cinema._id : null,
              category: ele.Film_strContent,
              name: ele.Film_strTitle,
              filmCode: ele.Film_strCode,
              censorRating: ele.Film_strCensor,
              filmContent: ele.Film_strContent,
              description: ele.Film_strDescription,
              shortName: ele.Film_strShortName,
              signText: ele.Film_strSignText,
              filmSignSequence: ele.Film_bytSignSequence,
              filmCategoryCode: ele.FilmCat_strCode,
              filmCategoryShortName: ele.FilmCat_strShortName,
              children: ele.Film_strChildren,
              duration: ele.Film_intDuration,
              filmStatus: ele.Film_strStatus,
              filmUpcomingFlag: ele.Film_strUpcomingFlag,
              filmFeatureFlag: ele.Film_strFeatureFlag,
              filmNowShowingFlag: ele.Film_strNowShowingFlag,
              filmOpeningDate: openingDate,
              filmDescriptionLong: ele.Film_strDescriptionLong,
              status: 1,
              languages,
              cast: castMembersString,
              isActive: true,
            },
            null,
            mappedTemplate
          );

          bulkOps.push({
            insertOne: { document: newMovieData }
          });
        }
      }

      if (bulkOps.length > 0) {
        await Movies.bulkWrite(bulkOps);
        const updatedMovies = await Movies.find({ cinemaId: strCinemaId }, { filmCode: 1, _id: 1 });
        updatedMovies.forEach(m => {
          if (m.filmCode) {
            movieResultMap.set(m.filmCode.trim().toUpperCase(), m._id);
          }
        });
      }

      console.log("movie sync done", strCinemaId, "New added:", bulkOps.length);
      return { movieResultMap, count: bulkOps.length };
    }
    return { movieResultMap: new Map(), count: 0 };
  } catch (error) {
    console.log(error, "cinema wise movie sync error");
    throw error;
  }
};
//#endregion
//#endregion

//#region Shows sync cinema wise
export const showSync = async (Cinema_strID, globalSessions = null, cinemaMap = null, movieMap = null, priceMap = null) => {
  try {
    const rawId = typeof Cinema_strID === "object" ? (Cinema_strID.Cinema_strID || Cinema_strID.cinemaId) : Cinema_strID;
    const cinemaIdUpper = (rawId || "").trim().toUpperCase();

    let resArray;
    if (globalSessions) {
      resArray = globalSessions.data?.data?.SessionList || globalSessions.data?.data;
    } else {
      try {
        const cinemaShowConfig = {
          method: "get",
          maxBodyLength: Infinity,
          url: `${process.env.VISTA_URL}/api.asmx/GetCinemawiseSession?CinemaId=${cinemaIdUpper}`,
          headers: {},
          timeout: 20000,
        };
        const response = await axios.request(cinemaShowConfig);
        resArray = response.data?.data?.SessionList || (Array.isArray(response.data?.data) ? response.data?.data : null);
      } catch (cinemaShowErr) {
        console.warn(`GetCinemawiseSession failed for ${cinemaIdUpper}, falling back to GetAllSession:`, cinemaShowErr.message);
      }

      if (!resArray) {
        const showConfig = {
          method: "get",
          maxBodyLength: Infinity,
          url: `${process.env.VISTA_URL}/api.asmx/GetAllSession?test=string`,
          headers: {},
          timeout: 60000,
        };
        const response = await axios.request(showConfig);
        resArray = response.data?.data?.SessionList;
      }
    }

    if (resArray && resArray.length) {
      const selectedMovieShows = resArray.filter((show) => {
        return (show.Cinema_strID || "").trim().toUpperCase() == cinemaIdUpper;
      });

      // De-duplicate API response
      const uniqueSelectedShows = Array.from(
        new Map(selectedMovieShows.map((s) => [s.Session_lngSessionId, s])).values()
      );

      // Deactivate upcoming shows not in the current Vista list for this cinema
      const sessionIds = uniqueSelectedShows.map(s => parseInt(s.Session_lngSessionId, 10)).filter(Boolean);
      if (sessionIds.length > 0) {
        await Shows.updateMany(
          {
            cinemaId: cinemaIdUpper,
            sessionRealShow: { $gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
            sessionId: { $nin: sessionIds },
            isActive: true
          },
          { $set: { isActive: false } }
        );
      }

      const bulkOps = [];
      for (const ele of uniqueSelectedShows) {
        const filmCode = (ele.Film_strCode || "").trim().toUpperCase();
        const pGroupCode = (ele.PGroup_strCode || "").trim().toUpperCase();

        // High-speed Map Lookups with DB fallback
        const cinema = (cinemaMap && cinemaMap.get(cinemaIdUpper)) || await Cinema.findOne({ cinemaId: cinemaIdUpper });
        const movieObjectId = (movieMap && movieMap.get(filmCode)) || (await Movies.findOne({ filmCode, cinemaId: cinemaIdUpper }))?._id;
        const priceObjectId = (priceMap && priceMap.get(pGroupCode)) || (await Price.findOne({ pGroupCode, cinemaId: cinemaIdUpper }))?._id;

        const parseVistaDate = (rawDate) => {
          if (!rawDate) return new Date();
          if (typeof rawDate === "string") {
            if (rawDate.includes("/Date(")) {
              const match = rawDate.match(/\/Date\((\d+)\)\//) || rawDate.match(/\d+/);
              if (match) return new Date(parseInt(match[1] || match[0], 10));
            }
            const d = new Date(rawDate);
            if (!isNaN(d.getTime())) return d;
          } else if (rawDate instanceof Date) {
            return rawDate;
          }
          return new Date();
        };

        const parsedSessionId = parseInt(ele.Session_lngSessionId, 10);

        const screenStatus = ele.Session_strStatus;

        const showData = {
          sessionId: parsedSessionId,
          cinemaId: cinemaIdUpper,
          filmCode: filmCode,
          screenNumber: ele.Screen_bytNum,
          layoutId: ele.Layout_intId,
          screenName: ele.Screen_strName,
          screenStatus: screenStatus,
          screenType: ele.Session_strType,
          sessionRealShow: parseVistaDate(ele.Session_dtmRealShow),
          sessionFinishShow: parseVistaDate(ele.Session_dtmFinishShow),
          pGroupCode: ele.PGroup_strCode,
          sessionSeatsAvail: ele.Session_intSeatsAvail,
          sessionSeatsTotal: ele.Session_intSeatsTotal,
          sessionSeatAllocation: ele.Session_strSeatAllocation,
          sessionComments: ele.Session_strComments,
          sessionFilmFirstShow: parseVistaDate(ele.Session_dtmFilmFirstShow),
          sessionHOSessionId: ele.Session_strHOSessionID,
          sessionAdditionalData: ele.Session_strAdditionalData,
          cinOperatorCode: ele.CinOperator_strCode,
          cinemaObjectId: cinema ? cinema._id : null,
          filmObjectId: movieObjectId || null,
          pGroupObjectId: priceObjectId || null,
          isActive: true,
          deletedStatus: 0,
        };

        bulkOps.push({
          updateOne: {
            filter: { sessionId: parsedSessionId, cinemaId: cinemaIdUpper },
            update: { $set: showData },
            upsert: true
          }
        });
      }

      if (bulkOps.length > 0) {
        const result = await Shows.bulkWrite(bulkOps);
        const newlyAddedCount = result.upsertedCount || 0;
        console.log("showSync done", cinemaIdUpper, "Shows newly added:", newlyAddedCount);
        return newlyAddedCount;
      }
      return 0;
    }
  } catch (error) {
    console.error("showSync error:", error);
    throw error;
  }
};
//#endregion
//#endregion


export const syncVistaCinemas = async (req, res) => {
  console.log("In sync cinema");

  try {
    cacheHelper.deleteManyCache([cacheKeys.upcomingMovieData]);
    cacheHelper.deleteKeysByPrefix("region_movies_data_");
    cacheHelper.deleteKeysByPrefix("recent_release_region_movie_data_");

    let { strCinemaId } = req.params;
    let dbSyncConfig = {
      method: "get",
      maxBodyLength: Infinity,
      url: `${process.env.VISTA_URL}/api.asmx/DatabaseSync?strCinemaId=${strCinemaId}`,
      headers: {},
      timeout: 25000,
    };
    if (strCinemaId) {
      console.log("Cinema sync with vista service", strCinemaId);

      const triggerBackgroundDataSync = () => {
        (async () => {
          try {
            await Logs.create({
              title: "Cinema wise sync process has been started",
              lastSync: Date.now(),
            });
            const [detailsRes, sessionRes, itemsRes] = await Promise.allSettled([
              axios.request(config),
              axios.request({
                method: "get",
                maxBodyLength: Infinity,
                url: `${process.env.VISTA_URL}/api.asmx/GetAllSession?test=string`,
                headers: {},
                timeout: 60000,
              }),
              axios.request(itemConfig),
            ]);
            const preFetchedDetails = detailsRes.status === "fulfilled" && detailsRes.value?.data?.Status == 1 ? detailsRes.value : null;
            const preFetchedSessions = sessionRes.status === "fulfilled" && sessionRes.value?.data?.Status == 1 ? sessionRes.value : null;
            const preFetchedItems = itemsRes.status === "fulfilled" && itemsRes.value?.data?.Status == 1 ? itemsRes.value : null;

            const { movieResultMap } = await movieSync(strCinemaId, preFetchedDetails);
            const { priceResultMap } = await priceDataSyncCinemaWise(strCinemaId, preFetchedDetails);
            await pricePackageDataSyncCinemaWise(strCinemaId, preFetchedDetails);
            await showSync(strCinemaId, preFetchedSessions, null, movieResultMap, priceResultMap);
            await todayShowSync(strCinemaId, preFetchedSessions, null, movieResultMap, priceResultMap);
            await itemDataSyncCinemaWise(strCinemaId, preFetchedItems);
            await Logs.create({
              title: "Cinema wise sync process has been completed",
              lastSync: Date.now(),
            });
            console.log("Sync all done for selected cinema", strCinemaId);
          } catch (bgErr) {
            console.error("Background cinema sync error:", strCinemaId, bgErr?.message || bgErr);
          }
        })();
      };

      axios
        .request(dbSyncConfig)
        .then(async (response) => {
          const cinema = await Cinema.findOne({
            cinemaId: strCinemaId,
            deletedStatus: 0,
          });

          if (response.data.Status == "0" || !response.data.Status) {
            const isDataTmpLock = String(response.data?.data || "").toLowerCase().includes("data.tmp");
            const hasDifferentUrl2 = !!(
              cinema &&
              cinema.cinemaWebServiceUrl &&
              cinema.cinemaWebServiceUrl2 &&
              cinema.cinemaWebServiceUrl.trim() !== cinema.cinemaWebServiceUrl2.trim()
            );
            const newActiveUrl = (!isDataTmpLock && hasDifferentUrl2)
              ? cinema.cinemaWebServiceUrl2
              : cinema?.cinemaWebServiceUrl;

            createVistaLog(
              null,
              null,
              "Cinema",
              "DatabaseSync",
              {
                ...dbSyncConfig,
                queryParameters: {
                  strCinemaId: strCinemaId,
                },
              },
              response.data,
              "Failed",
              strCinemaId,
              {
                cinemaName: cinema?.cinemaName,
                triggerSource: "manual",
                failedUrl: cinema?.cinemaWebServiceUrl,
                switchingToUrl: newActiveUrl,
                urlSwitchAttempted: !isDataTmpLock && hasDifferentUrl2,
              }
            );

            if (!isDataTmpLock && hasDifferentUrl2) {
              await Cinema.findOneAndUpdate(
                { cinemaId: strCinemaId, deletedStatus: 0 },
                [
                  {
                    $set: {
                      cinemaWebServiceUrl: cinema.cinemaWebServiceUrl2,
                      cinemaWebServiceUrl2: cinema.cinemaWebServiceUrl,
                    },
                  },
                ]
              );
            }

            if (newActiveUrl) {
              let updateUrlConfig = {
                method: "get",
                maxBodyLength: Infinity,
                url: `${process.env.VISTA_URL}/api.asmx/UpdateCinemawebservicesURL?strCinemaId=${strCinemaId}&strWebServiceURL=${newActiveUrl}`,
                headers: {},
                timeout: 15000,
              };

              const vistaLogRequest = {
                ...updateUrlConfig,
                queryParameters: {
                  strCinemaId: strCinemaId,
                  strWebServiceURL: newActiveUrl,
                },
              };

              axios
                .request(updateUrlConfig)
                .then((updateRes) => {
                  let vistaLogStatus = updateRes.data?.Status == 1 ? "Success" : "Failed";
                  createVistaLog(
                    null,
                    null,
                    "Cinema",
                    "UpdateCinemawebservicesURL",
                    vistaLogRequest,
                    updateRes.data,
                    vistaLogStatus,
                    strCinemaId,
                    {
                      cinemaName: cinema?.cinemaName,
                      triggerSource: "manual",
                      previousUrl: cinema?.cinemaWebServiceUrl,
                      updatedToUrl: newActiveUrl,
                      urlSwitched: !isDataTmpLock && hasDifferentUrl2,
                      switchedAt: new Date().toISOString(),
                    }
                  );
                })
                .catch((updateErr) => {
                  createVistaLog(
                    null,
                    null,
                    "Cinema",
                    "UpdateCinemawebservicesURL",
                    vistaLogRequest,
                    updateErr.response?.data,
                    "Failed",
                    strCinemaId,
                    {
                      cinemaName: cinema?.cinemaName,
                      triggerSource: "manual",
                      previousUrl: cinema?.cinemaWebServiceUrl,
                      attemptedUrl: newActiveUrl,
                      urlSwitched: !isDataTmpLock && hasDifferentUrl2,
                      errorMessage: updateErr.message,
                    }
                  );
                });
            }

            // Still sync existing Vista Central data into MongoDB
            triggerBackgroundDataSync();
            await Cinema.findOneAndUpdate(
              { cinemaId: strCinemaId, deletedStatus: 0 },
              {
                lastSync: Date.now(),
                lastSyncStatus: false,
              },
              { new: true }
            );

            return res.status(400).json({
              status: StatusCodes.BAD_REQUEST,
              message: response.data.data,
              data: [],
            });
          } else {
            createVistaLog(
              null,
              null,
              "Cinema",
              "DatabaseSync",
              {
                ...dbSyncConfig,
                queryParameters: {
                  strCinemaId: strCinemaId,
                },
              },
              response.data,
              "Success",
              strCinemaId,
              {
                cinemaName: cinema?.cinemaName,
                triggerSource: "manual",
                activeUrl: cinema?.cinemaWebServiceUrl,
              }
            );

            triggerBackgroundDataSync();

            await Cinema.findOneAndUpdate(
              { cinemaId: strCinemaId, deletedStatus: 0 },
              {
                lastSync: Date.now(),
                lastSyncStatus: true,
              },
              { new: true }
            );

            return res.status(200).json({
              status: StatusCodes.OK,
              message: ResponseMessage.DATA_SYNCED,
              data: [],
            });
          }
        })
        .catch(async (error) => {
          const cinemaDoc = await Cinema.findOne({ cinemaId: strCinemaId, deletedStatus: 0 });
          const hasDifferentUrl2 = !!(
            cinemaDoc?.cinemaWebServiceUrl &&
            cinemaDoc?.cinemaWebServiceUrl2 &&
            cinemaDoc.cinemaWebServiceUrl.trim() !== cinemaDoc.cinemaWebServiceUrl2.trim()
          );
          const newActiveUrl = hasDifferentUrl2
            ? cinemaDoc.cinemaWebServiceUrl2
            : cinemaDoc?.cinemaWebServiceUrl;

          createVistaLog(
            null,
            null,
            "Cinema",
            "DatabaseSync",
            {
              ...dbSyncConfig,
              queryParameters: {
                strCinemaId: strCinemaId,
              },
            },
            error.response?.data,
            "Failed",
            strCinemaId,
            {
              cinemaName: cinemaDoc?.cinemaName,
              triggerSource: "manual",
              failedUrl: cinemaDoc?.cinemaWebServiceUrl,
              switchingToUrl: newActiveUrl,
              urlSwitchAttempted: hasDifferentUrl2,
              errorMessage: error.message,
            }
          );

          await Cinema.findOneAndUpdate(
            { cinemaId: strCinemaId },
            {
              lastSync: Date.now(),
              lastSyncStatus: false,
            },
            { new: true }
          );

          triggerBackgroundDataSync();

          if (newActiveUrl) {
            try {
              let updateConfig = {
                method: "get",
                maxBodyLength: Infinity,
                url: `${process.env.VISTA_URL}/api.asmx/UpdateCinemawebservicesURL?strCinemaId=${strCinemaId}&strWebServiceURL=${newActiveUrl}`,
                timeout: 15000,
              };
              const response = await axios.request(updateConfig);

              const vistaLogRequest = {
                ...updateConfig,
                queryParameters: {
                  strCinemaId: strCinemaId,
                  strWebServiceURL: newActiveUrl,
                },
              };
              let vistaLogStatus = response.data?.Status == 1 ? "Success" : "Failed";
              createVistaLog(
                null,
                null,
                "Cinema",
                "UpdateCinemawebservicesURL",
                vistaLogRequest,
                response.data,
                vistaLogStatus,
                strCinemaId,
                {
                  cinemaName: cinemaDoc?.cinemaName,
                  triggerSource: "manual",
                  previousUrl: cinemaDoc?.cinemaWebServiceUrl,
                  updatedToUrl: newActiveUrl,
                  urlSwitched: hasDifferentUrl2,
                  switchedAt: new Date().toISOString(),
                }
              );
            } catch (updateErr) {
              createVistaLog(
                null,
                null,
                "Cinema",
                "UpdateCinemawebservicesURL",
                `${process.env.VISTA_URL}/api.asmx/UpdateCinemawebservicesURL?strCinemaId=${strCinemaId}&strWebServiceURL=${newActiveUrl}`,
                updateErr.response?.data,
                "Failed",
                strCinemaId,
                {
                  cinemaName: cinemaDoc?.cinemaName,
                  triggerSource: "manual",
                  previousUrl: cinemaDoc?.cinemaWebServiceUrl,
                  attemptedUrl: newActiveUrl,
                  urlSwitched: hasDifferentUrl2,
                  errorMessage: updateErr.message,
                }
              );
            }
          }

          return res.status(400).json({
            status: StatusCodes.BAD_REQUEST,
            message: "BAD REQUEST",
            data: error.message,
          });
        });
    }
  } catch (error) {
    return res.status(500).json({
      status: StatusCodes.OK,
      message: "INTERNAL_SERVER_ERROR",
      data: error.message,
    });
  }
};
//#endregion

//#region Cinema wise price sync
export const priceDataSyncCinemaWise = async (strCinemaId, preFetchedData = null, cinemaMap = null) => {
  try {
    let resArray;
    if (preFetchedData) {
      resArray = preFetchedData.data?.data?.Price;
    } else {
      const response = await axios.request(config);
      resArray = response.data?.data?.Price;
    }

    if (resArray && resArray.length) {
      const selectedPrice = resArray.filter((price) => {
        return price.Cinema_strID == strCinemaId;
      });

      // De-duplicate API response to prevent multiple ops for same key
      const uniqueSelectedPrice = Array.from(
        new Map(
          selectedPrice.map((p) => [
            `${p.Cinema_strID || ""}-${p.PGroup_strCode || ""}-${p.TType_strCode || ""}-${p.AreaCat_strCode || ""}-${p.BFee_strCode || ""}`.toUpperCase(),
            p,
          ])
        ).values()
      );

      const bulkOps = [];
      const incomingKeys = [];

      for (let i = 0; i < uniqueSelectedPrice.length; i++) {
        const ele = uniqueSelectedPrice[i];
        const cinemaId = (ele.Cinema_strID || "").toUpperCase();

        let cinema = null;
        if (cinemaMap) {
          cinema = cinemaMap.get(cinemaId);
        } else {
          cinema = await Cinema.findOne({ cinemaId });
        }

        const priceEffectFromMatch = ele.Price_dtmEffectFrom ? ele.Price_dtmEffectFrom.match(/\d+/) : null;
        const priceEffectTillMatch = ele.Price_dtmEffectTill ? ele.Price_dtmEffectTill.match(/\d+/) : null;

        const priceData = {
          cinemaId: cinemaId,
          pGroupCode: (ele.PGroup_strCode || "").toUpperCase(),
          tTypeCode: (ele.TType_strCode || "").toUpperCase(),
          areaCatCode: (ele.AreaCat_strCode || "").toUpperCase(),
          bFeeCode: (ele.BFee_strCode || "").toUpperCase(),
          tTypeDescription: ele.TType_strDescription,
          tTypeDescriptionAlt: ele.TType_strDescriptionAlt,
          priceSequence: ele.Price_intSequence,
          currentPrice: ele.Price_curPrice,
          priceChildTicket: ele.Price_strChildTicket,
          pricePackage: ele.Price_strPackage,
          priceComp: ele.Price_strComp,
          priceEffectFrom: priceEffectFromMatch
            ? new Date(parseInt(priceEffectFromMatch[0], 10))
            : new Date(),
          priceEffectTill: priceEffectTillMatch
            ? new Date(parseInt(priceEffectTillMatch[0], 10))
            : new Date(),
          priceTax1: ele.Price_curTax1,
          priceTax2: ele.Price_curTax2,
          priceTax3: ele.Price_curTax3,
          priceTax4: ele.Price_curTax4,
          priceAdditionalData: ele.Price_strAdditionalData,
          tTypeHOCode: ele.TType_strHOCode,
          cinemaObjectId: cinema ? cinema._id : null,
          deletedStatus: 0,
        };

        incomingKeys.push({
          pGroupCode: priceData.pGroupCode,
          tTypeCode: priceData.tTypeCode,
          areaCatCode: priceData.areaCatCode,
          bFeeCode: priceData.bFeeCode,
        });

        bulkOps.push({
          updateOne: {
            filter: {
              cinemaId: priceData.cinemaId,
              pGroupCode: priceData.pGroupCode,
              tTypeCode: priceData.tTypeCode,
              areaCatCode: priceData.areaCatCode,
              bFeeCode: priceData.bFeeCode,
            },
            update: { $set: priceData },
            upsert: true,
          },
        });
      }

      const priceResultMap = new Map();
      if (bulkOps.length > 0) {
        const result = await Price.bulkWrite(bulkOps);
        const newlyAddedCount = result.upsertedCount || 0;

        // Deferred Deletion: Remove prices no longer in Vista
        // We use $or to match the specific combinations for this cinema
        const allCurrentPrices = await Price.find(
          { cinemaId: strCinemaId.toUpperCase() },
          { pGroupCode: 1, tTypeCode: 1, areaCatCode: 1, bFeeCode: 1, _id: 1 }
        );

        const toDelete = allCurrentPrices.filter((existing) => {
          return !incomingKeys.some(
            (inc) =>
              inc.pGroupCode === existing.pGroupCode &&
              inc.tTypeCode === existing.tTypeCode &&
              inc.areaCatCode === existing.areaCatCode &&
              inc.bFeeCode === existing.bFeeCode
          );
        });

        if (toDelete.length > 0) {
          await Price.deleteMany({ _id: { $in: toDelete.map((d) => d._id) } });
        }

        // Re-map for showSync dependency
        const updatedPrices = await Price.find(
          { cinemaId: strCinemaId.toUpperCase() },
          { pGroupCode: 1, _id: 1 }
        );
        updatedPrices.forEach((p) => {
          if (p.pGroupCode) {
            priceResultMap.set(p.pGroupCode.trim().toUpperCase(), p._id);
          }
        });

        console.log("Pricing sync done", strCinemaId, "Newly added:", newlyAddedCount);
        return { priceResultMap, count: newlyAddedCount };
      }
      const existingPrices = await Price.find(
        { cinemaId: strCinemaId.toUpperCase() },
        { pGroupCode: 1, _id: 1 }
      );
      existingPrices.forEach((p) => {
        if (p.pGroupCode) {
          priceResultMap.set(p.pGroupCode.trim().toUpperCase(), p._id);
        }
      });
      return { priceResultMap, count: 0 };
    }
    return { priceResultMap: new Map(), count: 0 };
  } catch (error) {
    console.error("Price sync error:", error);
    throw error;
  }
};
//#endregion

//#region Cinema wise price package sync
export const pricePackageDataSyncCinemaWise = async (strCinemaId, preFetchedData = null, cinemaMap = null) => {
  try {
    let resArray;
    if (preFetchedData) {
      resArray = preFetchedData.data?.data?.Prices_Packages;
    } else {
      const response = await axios.request(config);
      resArray = response.data?.data?.Prices_Packages;
    }

    if (resArray && resArray.length) {
      const cinemaIdUpper = strCinemaId.trim().toUpperCase();
      const selectedPricePackage = resArray.filter((pricePackage) => {
        return (pricePackage.Cinema_strID || "").trim().toUpperCase() == cinemaIdUpper;
      });

      // De-duplicate API response
      const uniqueSelectedPkgs = Array.from(
        new Map(
          selectedPricePackage.map((p) => [
            `${p.Cinema_strID}-${p.PPack_strCode}-${p.PGroup_strCode}-${p.TType_strCode}`.toUpperCase(),
            p,
          ])
        ).values()
      );

      const bulkOps = [];
      const incomingKeys = [];

      for (let i = 0; i < uniqueSelectedPkgs.length; i++) {
        const ele = uniqueSelectedPkgs[i];

        const cinema = cinemaMap
          ? cinemaMap.get(cinemaIdUpper)
          : await Cinema.findOne({ cinemaId: cinemaIdUpper });
        const pPackStampMatch = (ele.PPack_dtmStamp || "").match(/\d+/);

        const pricePkgData = {
          cinemaId: cinemaIdUpper,
          pPackCode: (ele.PPack_strCode || "").trim().toUpperCase(),
          pGroupCode: (ele.PGroup_strCode || "").trim().toUpperCase(),
          tTypeCode: (ele.TType_strCode || "").trim().toUpperCase(),
          tTypeChildCode: ele.TType_strChildCode,
          itemStrItemId: ele.Item_strItemId,
          pPackQuantity: ele.PPack_curQuantity,
          pPackPriceEach: ele.PPack_curPriceEach,
          pPackStamp: pPackStampMatch
            ? new Date(parseInt(pPackStampMatch[0], 10))
            : new Date(),
          priceTax1: ele.Price_curTax1,
          priceTax2: ele.Price_curTax2,
          priceTax3: ele.Price_curTax3,
          priceTax4: ele.Price_curTax4,
          cinemaObjectId: cinema ? cinema._id : null,
          deletedStatus: 0,
        };

        incomingKeys.push({
          pPackCode: pricePkgData.pPackCode,
          pGroupCode: pricePkgData.pGroupCode,
          tTypeCode: pricePkgData.tTypeCode,
        });

        bulkOps.push({
          updateOne: {
            filter: {
              cinemaId: cinemaIdUpper,
              pPackCode: pricePkgData.pPackCode,
              pGroupCode: pricePkgData.pGroupCode,
              tTypeCode: pricePkgData.tTypeCode,
            },
            update: { $set: pricePkgData },
            upsert: true,
          },
        });
      }

      if (bulkOps.length > 0) {
        const result = await PricePackage.bulkWrite(bulkOps);
        const newlyAddedCount = result.upsertedCount || 0;

        // Deferred Deletion
        const allCurrentPkgs = await PricePackage.find(
          { cinemaId: cinemaIdUpper },
          { pPackCode: 1, pGroupCode: 1, tTypeCode: 1, _id: 1 }
        );

        const toDelete = allCurrentPkgs.filter((existing) => {
          return !incomingKeys.some(
            (inc) =>
              inc.pPackCode === existing.pPackCode &&
              inc.pGroupCode === existing.pGroupCode &&
              inc.tTypeCode === existing.tTypeCode
          );
        });

        if (toDelete.length > 0) {
          await PricePackage.deleteMany({
            _id: { $in: toDelete.map((d) => d._id) },
          });
        }
        console.log(
          "PricePackage sync done",
          cinemaIdUpper,
          "Newly added:",
          newlyAddedCount
        );
        return newlyAddedCount;
      }
      return 0;
    }
  } catch (error) {
    console.error("PricePackage sync error:", error);
    throw error;
  }
};
//#endregion

//#region Cinema wise item sync
export const itemDataSyncCinemaWise = async (strCinemaId, preFetchedData = null, cinemaMap = null) => {
  try {
    let resArray;
    if (preFetchedData) {
      resArray = preFetchedData.data?.data?.Itemlist;
    } else {
      const response = await axios.request(itemConfig);
      resArray = response.data?.data?.Itemlist;
    }

    if (resArray && resArray.length) {
      const selectedItems = resArray.filter((item) => {
        return item.Cinema_strID == strCinemaId;
      });

      const cinemaIdUpper = strCinemaId.toUpperCase();
      const existingItems = await Items.find({ cinemaId: cinemaIdUpper });
      const existingItemMap = new Map(existingItems.map(i => [i.itemId, i]));

      const bulkOps = [];
      const insertedItemIds = [];

      for (let i = 0; i < selectedItems.length; i++) {
        const ele = selectedItems[i];
        insertedItemIds.push(ele.Item_strID);
        
        const cinema = cinemaMap ? cinemaMap.get(cinemaIdUpper) : await Cinema.findOne({ cinemaId: cinemaIdUpper });
        const exist = existingItemMap.get(ele.Item_strID);

        const itemDateStampMatch = (ele.Item_dtmStamp || "").match(/\d+/);
        const itemDateStamp = itemDateStampMatch ? new Date(parseInt(itemDateStampMatch[0], 10)) : new Date();

        const itemData = {
          cinemaId: cinemaIdUpper,
          itemId: ele.Item_strID,
          itemDescription: ele.Item_strDescription,
          layoutId: ele.Layout_intId,
          itemPrice: ele.Item_intPrice,
          itemMasterItemCode: ele.Item_strMasterItemCode,
          itemAdditionalData: ele.Item_strAdditionalData,
          itemDateStamp: itemDateStamp,
          itemTax1: ele.Item_intTax1,
          itemTax2: ele.Item_intTax2,
          itemTax3: ele.Item_intTax3,
          itemTax4: ele.Item_intTax4,
          itemPackage: ele.Item_strPackage,
          cinemaOprCode: ele.CinOperator_strCode,
          cinemaObjectId: cinema ? cinema._id : null,
          oldItemDescription: ele.Item_strDescription,
          isActive: true,
        };

        // If exists and has manual edits, preserve description (maintaining existing logic)
        if (exist && exist.isEdit) {
          delete itemData.itemDescription;
        }

        bulkOps.push({
          updateOne: {
            filter: { itemId: ele.Item_strID, cinemaId: cinemaIdUpper },
            update: { $set: itemData },
            upsert: true
          }
        });
      }

      if (bulkOps.length > 0) {
        const result = await Items.bulkWrite(bulkOps);
        const newlyAddedCount = result.upsertedCount || 0;
        console.log("Item sync done", cinemaIdUpper, "Newly added:", newlyAddedCount);
        
        // Deactivate items not in the current list
        await Items.updateMany(
          { cinemaId: cinemaIdUpper, itemId: { $nin: insertedItemIds }, isActive: true },
          { $set: { isActive: false, type: "Other" } }
        );

        return newlyAddedCount;
      }
      return 0;
    }
  } catch (error) {
    console.error("itemDataSyncCinemaWise error:", error);
    throw error;
  }
};
//#endregion

//#region Today's Shows sync cinema wise
export const todayShowSync = async (strCinemaId, preFetchedData = null, cinemaMap = null, movieMap = null, priceMap = null) => {
  try {
    let resArray;
    if (preFetchedData) {
      resArray = preFetchedData.data?.data?.SessionList;
    } else {
      const showConfig = {
        method: "get",
        maxBodyLength: Infinity,
        url: `${process.env.VISTA_URL}/api.asmx/GetAllSession?test=string`,
        headers: {},
        timeout: 60000,
      };
      const response = await axios.request(showConfig);
      resArray = response.data?.data?.SessionList;
    }

    if (resArray && resArray.length) {
      const selectedShows = resArray.filter((item) => {
        return item.Cinema_strID == strCinemaId;
      });

      // De-duplicate API response by sessionId
      const uniqueSelectedShows = Array.from(
        new Map(selectedShows.map((s) => [s.Session_lngSessionId, s])).values()
      );

      const bulkOps = [];
      const cinemaIdUpper = strCinemaId.toUpperCase();
      const incomingSessionIds = [];

      for (let i = 0; i < uniqueSelectedShows.length; i++) {
        const ele = uniqueSelectedShows[i];
        incomingSessionIds.push(ele.Session_lngSessionId);

        const filmCodeUpper = (ele.Film_strCode || "").trim().toUpperCase();
        const pGroupCodeUpper = (ele.PGroup_strCode || "").trim().toUpperCase();

        // High speed Map lookups with DB fallback
        const cinema = (cinemaMap && cinemaMap.get(cinemaIdUpper))
          || await Cinema.findOne({ cinemaId: cinemaIdUpper });
        const filmObjectId = (movieMap && movieMap.get(filmCodeUpper))
          || (
              await Movies.findOne({
                filmCode: filmCodeUpper,
                cinemaId: cinemaIdUpper,
              })
            )?._id;
        const pGroupObjectId = (priceMap && priceMap.get(pGroupCodeUpper))
          || (
              await Price.findOne({
                pGroupCode: pGroupCodeUpper,
                cinemaId: cinemaIdUpper,
              })
            )?._id;

        const sessionRealshowMatch = (ele.Session_dtmRealShow || "").match(/\d+/);
        const sessionFinishShowMatch = (ele.Session_dtmFinishShow || "").match(/\d+/);
        const filmFirstShowMatch = (ele.Session_dtmFilmFirstShow || "").match(/\d+/);

        const screenStatus = ele.Session_strStatus;

        const todayShowData = {
          sessionId: ele.Session_lngSessionId,
          cinemaId: ele.Cinema_strID,
          filmCode: ele.Film_strCode,
          screenNumber: ele.Screen_bytNum,
          layoutId: ele.Layout_intId,
          screenName: ele.Screen_strName,
          screenStatus: screenStatus,
          screenType: ele.Session_strType,
          sessionRealShow: sessionRealshowMatch
            ? new Date(parseInt(sessionRealshowMatch[0], 10))
            : new Date(),
          sessionFinishShow: sessionFinishShowMatch
            ? new Date(parseInt(sessionFinishShowMatch[0], 10))
            : new Date(),
          pGroupCode: ele.PGroup_strCode,
          sessionSeatsAvail: ele.Session_intSeatsAvail,
          sessionSeatsTotal: ele.Session_intSeatsTotal,
          sessionSeatAllocation: ele.Session_strSeatAllocation,
          sessionComments: ele.Session_strComments,
          sessionFilmFirstShow: filmFirstShowMatch
            ? new Date(parseInt(filmFirstShowMatch[0], 10))
            : new Date(),
          sessionHOSessionId: ele.Session_strHOSessionID,
          sessionAdditionalData: ele.Session_strAdditionalData,
          cinOperatorCode: ele.CinOperator_strCode,
          cinemaObjectId: cinema ? cinema._id : null,
          filmObjectId: filmObjectId || null,
          pGroupObjectId: pGroupObjectId || null,
          isActive: true,
          deletedStatus: 0,
        };

        bulkOps.push({
          updateOne: {
            filter: {
              sessionId: ele.Session_lngSessionId,
              cinemaId: cinemaIdUpper,
            },
            update: { $set: todayShowData },
            upsert: true,
          },
        });
      }
      if (bulkOps.length > 0) {
        const result = await TodayShow.bulkWrite(bulkOps);
        const newlyAddedCount = result.upsertedCount || 0;

        // Deferred Deletion: Remove today's shows no longer in Vista for this cinema
        await TodayShow.deleteMany({
          cinemaId: cinemaIdUpper,
          sessionId: { $nin: incomingSessionIds },
        });
        console.log(
          "todayShowSync done",
          strCinemaId,
          "Newly added:",
          newlyAddedCount
        );
        return newlyAddedCount;
      }
      return 0;
    }
  } catch (error) {
    console.error("todayShowSync error:", error);
    throw error;
  }
};//#endregion
