import Coupon from "../../models/Coupons.js";
import StatusCodes from "http-status-codes";
import ResponseMessage from "../../utils/ResponseMessage.js";
import {
  decryptData,
  decryptPayment,
  handleErrorResponse,
  verifySignature,
} from "../../services/CommanService.js";
import mongoose from "mongoose";
import ApplyCoupon from "../../models/ApplyCoupon.js";
import AppliedCoupon from "../../models/AppliedCoupon.js";
// Get Coupons by Location
import { User } from "../../models/User.js";
import { getCouponCart, recalculateCartPrices } from "../../services/CouponCartService.js";
import Transaction from "../../models/Transaction.js";
import {
  applyCoupanService,
  rollbackCoupanService,
} from "../../services/vistaServices/promotionCoupan.js";
import {
  updateOrderService,
  parseOrderTickets,
  buildUpdateOrderXml,
  isVistaUpdateOrderEnabled,
} from "../../services/vistaServices/AddSeatsExService.js";
import Cinema from "../../models/Cinema.js";
import { createLog } from "../../services/LogsServices.js";
import { normalizePhoneNumber } from "../../utils/phoneNormalizer.js";

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Ticket total Vista currently holds for this order (gross until an UpdateOrder succeeds). */
// Must match the ticket total VistaPaymentHelper.buildMultiPaymentDetails tenders at commit.
const getVistaHeldTicketTotal = (addSeatData) =>
  addSeatData?.vistaTicketsTotal !== undefined
    ? Number(addSeatData.vistaTicketsTotal) || 0
    : Number(addSeatData?.grossTicketsTotal || addSeatData?.curTicketsTotal) || 0;

/**
 * Makes Vista hold `targetTicketTotal` for the order's tickets via UpdateOrder, using the
 * real ticket line Ids captured from AddSeatsEx. No-op when Vista already holds that total.
 * On success, records what Vista now holds in addSeatData.vistaTicketsTotal; the commit
 * tenders exactly that amount.
 *
 * @returns {Promise<{ success: boolean, unchanged?: boolean, reason?: string, vistaTicketsTotal?: number }>}
 */
export const syncVistaTicketPrice = async ({ cinemaCode, transId, addSeatData, targetTicketTotal }) => {
  const grossTotal = Number(addSeatData?.grossTicketsTotal) || 0;
  const heldPaise = Math.round(getVistaHeldTicketTotal(addSeatData) * 100);
  const targetPaise = Math.max(0, Math.round(Number(targetTicketTotal) * 100));

  if (heldPaise === targetPaise) {
    return { success: true, unchanged: true, vistaTicketsTotal: heldPaise / 100 };
  }

  let orderTickets = Array.isArray(addSeatData?.orderTickets) ? addSeatData.orderTickets : [];
  if (orderTickets.length === 0) {
    orderTickets = await parseOrderTickets(addSeatData?.strOrderData);
  }
  if (orderTickets.length === 0) {
    return { success: false, reason: "Order has no AddSeatsEx ticket lines (seats were added without AddSeatsEx)" };
  }

  let xml;
  let appliedTotalPaise;
  try {
    ({ xml, appliedTotalPaise } = buildUpdateOrderXml(orderTickets, targetPaise));
  } catch (err) {
    return { success: false, reason: err.message };
  }

  let result;
  try {
    result = await updateOrderService({ cinemaId: cinemaCode, strTransId: transId, strOrderXml: xml });
  } catch (err) {
    result = { success: false, strException: err.message };
  }

  const vistaTicketsTotal = appliedTotalPaise / 100;
  createLog({
    transaction_id: transId,
    type: "Booking",
    step: {
      logType: "updateVistaOrderPrice",
      success: result.success === true,
      fromTicketTotal: heldPaise / 100,
      toTicketTotal: vistaTicketsTotal,
      orderXml: xml,
      intException: result.intException,
      message: result.success
        ? `Vista ticket total updated from ₹${heldPaise / 100} to ₹${vistaTicketsTotal}`
        : `Vista UpdateOrder failed: ${result.strException || "unknown error"}`,
      timestamp: new Date().toISOString(),
    },
  });

  if (!result.success) {
    return { success: false, reason: result.strException || "UpdateOrder failed" };
  }

  await Transaction.updateOne(
    { initTransId: transId },
    {
      $set: {
        "addSeatData.vistaTicketsTotal": String(vistaTicketsTotal),
        vistaOrderUpdated: Math.round(grossTotal * 100) !== appliedTotalPaise,
      },
    }
  );
  return { success: true, vistaTicketsTotal };
};

/** Resolves the Vista cinema code (e.g. CN04) for a transaction. */
const resolveCinemaDoc = async (tx, ...fallbackIds) => {
  if (tx?.cinemaId && typeof tx.cinemaId === "object" && tx.cinemaId.cinemaId) return tx.cinemaId;
  for (const id of [tx?.cinemaId, ...fallbackIds]) {
    if (id && mongoose.Types.ObjectId.isValid(String(id))) {
      const doc = await Cinema.findById(id);
      if (doc) return doc;
    }
  }
  return null;
};

// Get Coupons by Location
export const couponCart = async (req, res) => {
  try {
    const text = req.body.data;
    const tempData = decryptPayment("testText123", text);
    const payload = JSON.parse(tempData);

    const {
      coupons,
      ticketTotal,
      fnbprice,
      cityId,
      cinemaObjectId,
      movieLanguage,
      autoApply,
      transId,
      deviceType,
      userTicketSpentAmount,
      quantity,
      couponDetails,
      isCoupan,
      rewardCoins = 0,
      tTypeCode,
      // } = req.body;
    } = payload;
    // let { selectedFood } = req.body;
    let { selectedFood } = payload;

    let userId = req.user;

    selectedFood =
      selectedFood &&
      selectedFood?.map((food) => {
        return {
          ...food,
          name: food.itemDescription,
          price: food.itemPrice * food.quantity,
          itemPriceByQuantity: food.itemBasePrice * food.quantity,
        };
      });

    const rawCartSource = payload.utm_source || payload.utm_Source;
    const rawCartCampaign = payload.utm_campaign || payload.utm_Campaign;
    let resolvedCartSource;
    if (rawCartSource) {
      const s = String(rawCartSource).toLowerCase().trim();
      if (s === "whatsapp" || s === "wp" || s === "wa" || s.startsWith("wp_")) {
        resolvedCartSource = "whatsapp";
      } else if (
        s === "justdial" ||
        s === "jd" ||
        s === "just_dial" ||
        s === "just-dial" ||
        s.startsWith("jd_")
      ) {
        resolvedCartSource = "justdial";
      } else {
        resolvedCartSource = s;
      }
    }
    const resolvedCartCampaign = rawCartCampaign ? String(rawCartCampaign).toLowerCase().trim() : undefined;
    const rawCartPhone = payload.phone || payload.mobile;

    await Transaction.findOneAndUpdate(
      { initTransId: transId },
      {
        $set: {
          fAndBDetails: selectedFood,
          ...(resolvedCartSource && resolvedCartSource !== "direct" ? { utm_source: resolvedCartSource } : {}),
          ...(resolvedCartCampaign ? { utm_campaign: resolvedCartCampaign } : {}),
          ...(rawCartPhone ? { normalized_phone: normalizePhoneNumber(rawCartPhone) } : {}),
        },
      }
    );

    let FBamount =
      selectedFood.length > 0
        ? selectedFood.reduce(
            (acc, item) => acc + (item.itemPriceByQuantity || 0),
            0
          )
        : 0;


    const existingTx = await Transaction.findOne({ initTransId: transId });
    // Always use immutable gross tickets total if available to prevent compounding discount loop
    const vistaGross =
      Number(existingTx?.addSeatData?.grossTicketsTotal) ||
      Number(existingTx?.commitBookingData?.grossTicketsTotal) ||
      Number(existingTx?.addSeatData?.curTicketsTotal) ||
      Number(existingTx?.addSeatData?.curTotal) ||
      0;
    const resolvedTicketTotal = vistaGross > 0 ? vistaGross : ticketTotal;

    // Concessions auto-attached in Vista AddSeats (e.g. mandatory 3D glasses)
    const addSeatConcession = Number(existingTx?.addSeatData?.curFoodTotal) || 0;
    const resolvedFnbPrice = (Number(fnbprice) || 0) + addSeatConcession;

    const cart = await getCouponCart(
      coupons,
      resolvedTicketTotal,
      resolvedFnbPrice,
      cityId,
      cinemaObjectId,
      movieLanguage,
      autoApply,
      userId,
      deviceType,
      userTicketSpentAmount,
      quantity,
      transId,
      couponDetails,
      rewardCoins
    );

    let coupanResponse = null;
    let totalDiscount = 0;
    let discountTarget = "All";
    let matchedCouponDoc = null;
    let isCouponSuccessfullyApplied = false;

    let couponCode = "";
    if (Array.isArray(coupons) && coupons.length > 0) {
      couponCode = typeof coupons[0] === "string" ? coupons[0] : (coupons[0]?.couponTitle || coupons[0]?.coupan_code || "");
    }
    // Only reuse existing coupon if request was not an explicit coupon-cart refresh with empty coupons
    if (!couponCode && isCoupan !== true && existingTx?.coupan?.coupanCode) {
      couponCode = existingTx.coupan.coupanCode;
    }

    if (couponCode) {
      // 1. Try Vista Promo SOAP service if couponDetails is available
      if (couponDetails) {
        try {
          const detailsForVista = {
            ...couponDetails,
            total_ticket_amount: resolvedTicketTotal,
            coupan_code: Array.isArray(couponDetails.coupan_code)
              ? couponDetails.coupan_code
              : [couponCode],
          };
          coupanResponse = await applyCoupanService(detailsForVista, transId);
          if (coupanResponse?.blnSuccess && coupanResponse.blnSuccess.includes("true")) {
            totalDiscount = Number(coupanResponse?.fltAmount?.[0]) || 0;
            isCouponSuccessfullyApplied = true;

            const rewardDesc = String(coupanResponse?.strRewards?.[0] || "");
            const msgDesc = String(coupanResponse?.strMessage?.[0] || "");
            const is100PercentVista =
              /100\s*%/i.test(rewardDesc) ||
              /discount\s*100\b/i.test(rewardDesc) ||
              /100\s*%\s*discount/i.test(msgDesc) ||
              /discount\s*of\s*100\s*%/i.test(msgDesc);

            if (is100PercentVista) {
              totalDiscount = resolvedTicketTotal;
            }
          }
        } catch (err) {
          console.warn(`[CouponCart] Vista promo applyCoupanService unavailable for ${couponCode}:`, err.message);
        }
      }

      // Check MongoDB for coupon rules or fallback
      try {
        const currentDate = new Date();
        const exactTitleRegex = new RegExp(`^${escapeRegex(couponCode.trim())}$`, "i");
        matchedCouponDoc = await Coupon.findOne({
          couponTitle: { $regex: exactTitleRegex },
          deletedStatus: 0,
          isActive: true,
          couponStartDate: { $lte: currentDate },
          couponEndDate: { $gte: currentDate },
        });

        if (!matchedCouponDoc) {
          matchedCouponDoc = await Coupon.findOne({
            couponTitle: { $regex: exactTitleRegex },
            deletedStatus: 0,
            isActive: true,
          });
        }

        // Prefix match (e.g. a "TST4321" rule for Vista unique codes like "TST4321UN68GWQ")
        // only once Vista's promo service has validated the full code. Never on its own,
        // otherwise any made-up code starting with a coupon title would get the discount.
        if (!matchedCouponDoc && isCouponSuccessfullyApplied) {
          const allCoupons = await Coupon.find({ deletedStatus: 0, isActive: true });
          matchedCouponDoc = allCoupons.find((c) =>
            couponCode.toUpperCase().startsWith(c.couponTitle.toUpperCase())
          );
        }

        // Enforce date, cinema, show, and overall usage limits on matched DB coupon
        if (matchedCouponDoc) {
          const txShowId = existingTx?.showId || req.body?.showId;
          const txCinemaObjId = existingTx?.cinemaId || cinemaObjectId;

          const isExpiredByDate =
            (matchedCouponDoc.couponStartDate && currentDate < new Date(matchedCouponDoc.couponStartDate)) ||
            (matchedCouponDoc.couponEndDate && currentDate > new Date(matchedCouponDoc.couponEndDate));

          const failsCinemaCheck =
            Array.isArray(matchedCouponDoc.cinemaObjectId) &&
            matchedCouponDoc.cinemaObjectId.length > 0 &&
            txCinemaObjId &&
            !matchedCouponDoc.cinemaObjectId.some((id) => String(id) === String(txCinemaObjId));

          const failsShowCheck =
            Array.isArray(matchedCouponDoc.showId) &&
            matchedCouponDoc.showId.length > 0 &&
            (!txShowId || !matchedCouponDoc.showId.some((id) => String(id) === String(txShowId)));

          let failsOverallUsage = false;
          if (matchedCouponDoc.couponCodeOverAllUsage > 0) {
            const usedCount = await Transaction.countDocuments({
              deletedStatus: 0,
              status: 1,
              couponId: matchedCouponDoc._id,
            });
            if (usedCount >= matchedCouponDoc.couponCodeOverAllUsage) {
              failsOverallUsage = true;
              await Coupon.updateOne({ _id: matchedCouponDoc._id }, { $set: { isActive: false } }).catch(() => {});
            }
          }

          if (isExpiredByDate || failsCinemaCheck || failsShowCheck || failsOverallUsage) {
            matchedCouponDoc = null;
          }
        }
      } catch (dbErr) {
        console.warn(`[CouponCart] DB Coupon lookup error for ${couponCode}:`, dbErr.message);
      }

      const is100PercentDoc =
        matchedCouponDoc &&
        parseFloat(matchedCouponDoc.discount) === 100 &&
        (matchedCouponDoc.discountType === "%" || matchedCouponDoc.discountType === "percentage");

      const isKnown100PercentCoupon = is100PercentDoc;

      // 2. If not successfully applied via Vista, check MongoDB Coupon collection
      if (!isCouponSuccessfullyApplied) {
        if (matchedCouponDoc) {
          discountTarget = matchedCouponDoc.couponType || "All";
          const discountVal = parseFloat(matchedCouponDoc.discount) || 0;
          if (matchedCouponDoc.discountType === "flat") {
            totalDiscount = discountVal;
          } else if (matchedCouponDoc.discountType === "%") {
            const applicableBase =
              discountTarget === "F&B" || discountTarget === "Food"
                ? resolvedFnbPrice
                : resolvedTicketTotal;

            if (discountVal === 100 || isKnown100PercentCoupon) {
              totalDiscount = applicableBase;
            } else {
              totalDiscount = (applicableBase * discountVal) / 100;
              if (matchedCouponDoc.couponUpTo && totalDiscount > parseFloat(matchedCouponDoc.couponUpTo)) {
                totalDiscount = parseFloat(matchedCouponDoc.couponUpTo);
              }
            }
          }
          totalDiscount = Math.min(totalDiscount, resolvedTicketTotal + resolvedFnbPrice);
          if (totalDiscount > 0) {
            isCouponSuccessfullyApplied = true;
          }
        }
      }

      // If applied (either via Vista or DB), ensure 100% coupon discounts entire applicable base
      const fnbCap = Number(matchedCouponDoc?.fnbDiscountUpTo) || 0;
      if (isCouponSuccessfullyApplied && isKnown100PercentCoupon) {
        if (fnbCap > 0) {
          discountTarget = "Cinema";
          totalDiscount = resolvedTicketTotal + Math.min(resolvedFnbPrice, fnbCap);
        } else if (discountTarget === "F&B" || discountTarget === "Food") {
          totalDiscount = resolvedFnbPrice;
        } else if (discountTarget === "All") {
          totalDiscount = resolvedTicketTotal + resolvedFnbPrice;
        } else {
          totalDiscount = resolvedTicketTotal;
        }
      }

      // 3. If successfully applied (either via Vista or DB), recalculate cart prices
      if (isCouponSuccessfullyApplied && totalDiscount > 0) {
        recalculateCartPrices(cart, totalDiscount, discountTarget);

        cart.isCouponUsage = true;
        cart.isOverAllCouponUsage = true;
        if (matchedCouponDoc) {
          cart.ticketCart.coupons = [
            {
              _id: matchedCouponDoc._id,
              couponTitle: matchedCouponDoc.couponTitle,
              discount: matchedCouponDoc.discount,
              discountType: matchedCouponDoc.discountType,
              couponUpTo: matchedCouponDoc.couponUpTo,
              couponCategory: matchedCouponDoc.couponCategory,
            },
          ];
        } else {
          cart.ticketCart.coupons = [couponCode];
        }
      }
    }

    // Push the ticket price the customer actually pays to Vista (UpdateOrder), so Vista
    // records the real price and tax. Only for cinemas whose seats were added via AddSeatsEx.
    let couponRejectedReason = "";
    if (existingTx?.addSeatData && !existingTx.addSeatData.vistaTransCancelled) {
      const cinemaDoc = await resolveCinemaDoc(existingTx, cinemaObjectId, couponDetails?.cinema_id);
      if (cinemaDoc && existingTx.cinemaId == null) {
        await Transaction.updateOne({ initTransId: transId }, { $set: { cinemaId: cinemaDoc._id } }).catch(() => {});
      }

      if (cinemaDoc?.cinemaId && isVistaUpdateOrderEnabled(cinemaDoc.cinemaId)) {
        const sync = await syncVistaTicketPrice({
          cinemaCode: cinemaDoc.cinemaId,
          transId,
          addSeatData: existingTx.addSeatData,
          targetTicketTotal: cart.ticketCart.total,
        });

        if (!sync.success && isCouponSuccessfullyApplied && totalDiscount > 0) {
          // Vista would not take the discounted price: drop the coupon before payment so
          // the customer never pays a price Vista doesn't know about.
          couponRejectedReason = "Coupon could not be applied for this show. Please try again or remove it.";
          if (coupanResponse?.lngTrans?.[0] && cinemaDoc?._id) {
            rollbackCoupanService({
              lngSessionId: coupanResponse.lngTrans[0],
              coupanCode: couponCode,
              cinemaId: cinemaDoc._id,
            }).catch((err) => console.warn(`[CouponCart] Promo rollback failed for ${transId}:`, err.message));
          }
          isCouponSuccessfullyApplied = false;
          totalDiscount = 0;
          matchedCouponDoc = null;
          recalculateCartPrices(cart, 0);
          cart.ticketCart.coupons = [];

          // Vista may still hold an earlier coupon price; bring it back in line with the cart.
          await syncVistaTicketPrice({
            cinemaCode: cinemaDoc.cinemaId,
            transId,
            addSeatData: existingTx.addSeatData,
            targetTicketTotal: cart.ticketCart.total,
          });
        }
      }
    }

    cart.foodCart.totalAmountByBase = FBamount;

    const discountedTicketTotal = Number(cart.ticketCart?.total) || 0;
    const finalDiscountedPrice = Number(cart.finalAmount) || 0;
    const grossTicketsTotal = String(
      existingTx?.addSeatData?.grossTicketsTotal ||
      existingTx?.commitBookingData?.grossTicketsTotal ||
      vistaGross ||
      resolvedTicketTotal ||
      cart.ticketCart?.ticketTotal ||
      0
    );
    const curBookingFee = Number(existingTx?.addSeatData?.curBookingFee) || 0;
    const curFoodTotal = Number(existingTx?.addSeatData?.curFoodTotal) || 0;
    const netCurTotal = discountedTicketTotal + curBookingFee + curFoodTotal;

    const txUpdateSet = {
      finalBookingCalculation: cart,
      finalPrice: finalDiscountedPrice,
      totalPrice: Number(grossTicketsTotal) + curFoodTotal + curBookingFee,
      discountAmount: Number(cart.totalDiscount) || 0,
      discountCouponStatus: (cart.totalDiscount || 0) > 0,
    };

    if (existingTx?.addSeatData) {
      txUpdateSet["addSeatData.grossTicketsTotal"] = grossTicketsTotal;
      txUpdateSet["addSeatData.curTicketsTotal"] = String(discountedTicketTotal);
      txUpdateSet["addSeatData.curTotal"] = String(netCurTotal);
      txUpdateSet["addSeatData.discountAmount"] = cart.ticketCart?.discountAmount || 0;
      txUpdateSet["addSeatData.curTicketsTax1"] = String(cart.ticketCart?.cgst || 0);
      txUpdateSet["addSeatData.curTicketsTax2"] = String(cart.ticketCart?.sgst || 0);
    }

    if (isCouponSuccessfullyApplied && totalDiscount > 0) {
      const ticketDiscount = (resolvedTicketTotal - cart.ticketCart.membershipDiscount) - cart.ticketCart.total;
      const discountOn = ticketDiscount > 0 ? "Ticket" : "F&B";
      txUpdateSet.coupan = {
        coupanCode: couponCode,
        lngSessionId: coupanResponse?.lngTrans?.[0] || "",
        discountOn: discountOn,
        discountValue: cart.totalDiscount,
      };
      if (matchedCouponDoc?._id) {
        txUpdateSet.couponId = [matchedCouponDoc._id];
      }
    }

    const txUpdateObj = { $set: txUpdateSet };
    if (!isCouponSuccessfullyApplied || totalDiscount <= 0) {
      txUpdateObj.$unset = { coupan: "", couponId: "" };
    }

    await Transaction.findOneAndUpdate(
      { initTransId: transId },
      txUpdateObj
    );

    createLog({
      transaction_id: transId,
      type: "Booking",
      step: {
        logType: "cartWholeCalculation",
        success: true,
        message: `Cart whole calculation: tickets ₹${cart.ticketCart?.total || 0}, F&B ₹${cart.foodCart?.total || 0}, convenience fee ₹${cart.convenienceFeesObject?.total || 0}, discount ₹${cart.totalDiscount || 0}, final amount ₹${cart.finalAmount || 0}`,
        cart: JSON.parse(JSON.stringify(cart)),
        timestamp: new Date().toISOString(),
      },
    });

    console.log(
      `[CouponCart] Cart whole calculation for transId ${transId}:`,
      JSON.stringify(cart, null, 2)
    );

    createLog({
      transaction_id: transId,
      type: "Booking",
      step: {
        logType: "finalBookingCalculation",
        success: true,
        finalAmount: cart.finalAmount,
        totalDiscount: cart.totalDiscount,
        ticketTotal: cart.ticketCart?.total,
        fnbTotal: cart.foodCart?.total,
        convenienceFee: cart.convenienceFeesObject?.total || 0,
        rewardDiscount: cart.rewardDiscountApplied || 0,
        couponCode: cart.ticketCart?.coupons?.[0] || null,
        message: `Final booking calculation saved: finalAmount ₹${cart.finalAmount}, totalDiscount ₹${cart.totalDiscount}`,
        timestamp: new Date().toISOString(),
      },
    });

    console.log(
      `[CouponCart] Final booking calculation saved for transId ${transId}: finalAmount ₹${cart.finalAmount}, totalDiscount ₹${cart.totalDiscount}`
    );

    const successMsg = coupanResponse?.strMessage?.[0] || "Coupon applied successfully";
    const failMsg =
      couponRejectedReason ||
      coupanResponse?.strException?.[0] ||
      (couponCode ? "Invalid or expired coupon" : "Cart updated");

    return res.status(200).json({
      status: StatusCodes.OK,
      message: isCouponSuccessfullyApplied ? successMsg : (couponCode ? failMsg : "Cart updated"),
      data: cart,
    });
  } catch (error) {
    console.log(error, "error in couponCart");
    return handleErrorResponse(res, error);
  }
};

export const removeCouponFromCart = async (req, res) => {
  try {
    const { transId, couponCode, cinemaId } = req.body;
    const findRecord = await Transaction.findOne({
      initTransId: transId,
    });
    if (!findRecord) {
      return res.status(404).json({
        status: StatusCodes.NOT_FOUND,
        message: ResponseMessage.NO_TRANSACTIONS_FOUND,
        data: [],
      });
    }

    // Put the full ticket price back in Vista if a coupon price was pushed there.
    if (findRecord.addSeatData && !findRecord.addSeatData.vistaTransCancelled) {
      const cinemaDoc = await resolveCinemaDoc(findRecord, findRecord.cinemaId);
      if (cinemaDoc?.cinemaId && isVistaUpdateOrderEnabled(cinemaDoc.cinemaId)) {
        const sync = await syncVistaTicketPrice({
          cinemaCode: cinemaDoc.cinemaId,
          transId,
          addSeatData: findRecord.addSeatData,
          targetTicketTotal:
            Number(findRecord.addSeatData.grossTicketsTotal) ||
            Number(findRecord.commitBookingData?.grossTicketsTotal) ||
            Number(findRecord.addSeatData.curTicketsTotal) ||
            0,
        });
        if (!sync.success) {
          // Vista still holds the coupon price, so keep the coupon: removing it here would
          // charge the customer the full price for an order Vista has at the discounted one.
          return res.status(409).json({
            status: StatusCodes.CONFLICT,
            message: "Could not remove the coupon right now. Please try again.",
            data: [],
          });
        }
      }
    }

    const activeCouponCode = findRecord.coupan?.coupanCode || couponCode;
    if (findRecord.coupan?.lngSessionId && cinemaId && activeCouponCode) {
      try {
        const response = await rollbackCoupanService({
          lngSessionId: findRecord.coupan.lngSessionId,
          coupanCode: activeCouponCode,
          cinemaId: cinemaId,
        });
        if (!response?.blnSuccess?.includes("true")) {
          console.warn("[removeCouponFromCart] Vista rollback returned non-success, unsetting coupon in DB anyway.");
        }
      } catch (rollbackErr) {
        console.warn("[removeCouponFromCart] Vista rollback failed:", rollbackErr.message);
      }
    }

    const grossTicketsTotal = String(
      findRecord.addSeatData?.grossTicketsTotal ||
      findRecord.commitBookingData?.grossTicketsTotal ||
      findRecord.addSeatData?.curTicketsTotal ||
      0
    );
    const curBookingFee = Number(findRecord.addSeatData?.curBookingFee) || 0;
    const curFoodTotal = Number(findRecord.addSeatData?.curFoodTotal) || 0;
    const undiscountedTotal = Number(grossTicketsTotal) + curFoodTotal + curBookingFee;
    const convFee = findRecord.finalBookingCalculation?.convenienceFeesObject?.total || 0;

    await Transaction.findOneAndUpdate(
      { initTransId: transId },
      {
        $unset: {
          coupan: "",
          couponId: "",
        },
        $set: {
          discountCouponStatus: false,
          discountAmount: 0,
          finalPrice: undiscountedTotal + convFee,
          totalPrice: undiscountedTotal,
          "addSeatData.curTicketsTotal": grossTicketsTotal,
          "addSeatData.curTotal": String(undiscountedTotal),
          "addSeatData.discountAmount": 0,
        },
      }
    );
    return res.status(200).json({
      status: StatusCodes.OK,
      message: ResponseMessage.COUPON_REMOVED,
      data: [],
    });
  } catch (error) {
    console.log(error, "error in removeCouponFromCart");
    return handleErrorResponse(res, error);
  }
};
