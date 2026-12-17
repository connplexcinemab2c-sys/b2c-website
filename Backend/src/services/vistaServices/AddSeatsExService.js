import axios from "axios";
import { parseStringPromise } from "xml2js";
import Cinema from "../../models/Cinema.js";

// Helper to strip namespace prefix from XML tags
const stripPrefix = (name) => {
  const i = name.indexOf(":");
  return i < 0 ? name : name.substring(i + 1);
};

/**
 * Service to execute the SOAP blnAddSeatsEx call on a cinema's Vista web service.
 *
 * @param {Object} params
 * @param {string} params.cinemaId - The cinema ID (e.g. CN43)
 * @param {string} params.strTransId - Temporary transaction ID
 * @param {number|string} params.lngSessionId - Show session ID
 * @param {string} params.strOrderXml - Ticket order XML configuration
 * @param {boolean} [params.blnUserSelectedSeating=false] - Seating flag
 * @param {string} [params.strAdditionalParameters=""] - Optional extra parameters
 */
export const addSeatsExService = async ({
  cinemaId,
  strTransId,
  lngSessionId,
  strOrderXml,
  blnUserSelectedSeating = false,
  strAdditionalParameters = "",
}) => {
  // Find the cinema configuration to get the branch code and web service URL
  const cinema = await Cinema.findOne({ cinemaId });
  if (!cinema) {
    throw new Error(`Cinema with ID ${cinemaId} not found`);
  }

  const url = cinema.cinemaWebServiceUrl || cinema.cinemaWebServiceUrl2;
  if (!url) {
    throw new Error(`Cinema web service URL not configured for ${cinemaId}`);
  }

  const cinemaBranchCode = cinema.cinemaBranchCode || "";

  // Construct SOAP Envelope calling objExecute with blnAddSeatsEx
  const soapEnvelope = `<?xml version="1.0" encoding="utf-8"?>
<soap:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">
  <soap:Body>
    <objExecute xmlns="http://www.bigtree.co.in">
      <strCommand>blnAddSeatsEx</strCommand>
      <strParam1>${cinemaBranchCode}</strParam1>
      <strParam2>${strTransId}</strParam2>
      <strParam3>${lngSessionId}</strParam3>
      <strParam4><![CDATA[${strOrderXml}]]></strParam4>
      <strParam5>${blnUserSelectedSeating}</strParam5>
      <strParam6>${strAdditionalParameters}</strParam6>
      <strParam7></strParam7>
      <strParam8></strParam8>
      <strParam9></strParam9>
      <strParam10></strParam10>
      <strParam11></strParam11>
      <strParam12></strParam12>
      <strParam13></strParam13>
      <strParam14></strParam14>
      <strParam15></strParam15>
    </objExecute>
  </soap:Body>
</soap:Envelope>`;

  console.log(`Sending blnAddSeatsEx SOAP request to: ${url}`);
  const response = await axios.post(url, soapEnvelope, {
    headers: {
      "Content-Type": "text/xml; charset=utf-8",
      SOAPAction: "http://www.bigtree.co.in/objExecute",
    },
    timeout: 30000,
  });

  // Parse the SOAP response
  const parsed = await parseStringPromise(response.data, {
    tagNameProcessors: [stripPrefix],
  });

  const body = parsed.Envelope.Body[0];
  const objExecuteResponse = body.objExecuteResponse[0];
  const objExecuteResult = objExecuteResponse.objExecuteResult[0];

  const blnSuccess = objExecuteResult.blnSuccess[0] === "true";
  const intException = parseInt(objExecuteResult.intException[0] || "0", 10);
  const strException = objExecuteResult.strException[0] || "";

  if (!blnSuccess) {
    return {
      success: false,
      intException,
      strException,
    };
  }

  // Parse the serialized properties returned inside strData XML
  const strData = objExecuteResult.strData ? objExecuteResult.strData[0] : "";
  const properties = {
    strOrderData: strData,
  };

  if (strData) {
    try {
      const dataParsed = await parseStringPromise(strData, {
        tagNameProcessors: [stripPrefix],
      });
      const rootKey = Object.keys(dataParsed)[0];
      const root = dataParsed[rootKey];

      if (rootKey === "OrderData" || rootKey === "orderData") {
        properties.orderData = root;
        if (root.Tickets && root.Tickets[0] && root.Tickets[0].Ticket) {
          properties.tickets = Array.isArray(root.Tickets[0].Ticket)
            ? root.Tickets[0].Ticket
            : [root.Tickets[0].Ticket];
        }
      }

      for (const key in root) {
        const val = root[key];
        if (Array.isArray(val)) {
          // If it's a string, store it directly, otherwise keep the structure
          if (typeof val[0] === "string") {
            properties[key] = val[0];
          } else {
            properties[key] = val[0];
          }
        } else {
          properties[key] = val;
        }
      }
    } catch (parseErr) {
      console.error("Error parsing strData XML response:", parseErr);
    }
  }

  return {
    success: true,
    intException,
    strException,
    properties,
    strOrderData: strData,
  };
};

// Master fallback map of cinema license codes from tblLicenses
export const CINEMA_LICENSE_MAP = {
  CN01: "7329",
  CN02: "6428",
  CN03: "6443",
  CN04: "8214",
  CN05: "6523",
  CN06: "7396",
  CN07: "8357",
  CN08: "8319",
  CN09: "7429",
  CN10: "8429",
  CN11: "6581",
  CN12: "7954",
  CN13: "8100",
  CN14: "8283",
  CN15: "7312",
  CN16: "8177",
  CN17: "8163",
  CN18: "8197",
  CN19: "7274",
  CN20: "8035",
  CN21: "8278",
  CN22: "6563",
  CN23: "7344",
  CN24: "8423",
  CN25: "7228",
  CN26: "8294",
  CN27: "8077",
  CN28: "8432",
  CN29: "8255",
  CN30: "6302",
  CN31: "8220",
  CN32: "8196",
  CN33: "8222",
  CN34: "6431",
  CN35: "6579",
  CN36: "7462",
  CN37: "8184",
  CN38: "8401",
  CN39: "7323",
  CN40: "8415",
  CN41: "8186",
  CN42: "6445",
  CN43: "8369",
  CN44: "7501",
  CN45: "6571",
  CN46: "6358",
  CN47: "8245",
  CN91: "8190",
  CN92: "8012",
  CN93: "8289",
  CN94: "6655",
  CN95: "8187",
  CN96: "6477",
};

/**
 * Resolves the properly formatted License String (WWW--<Code>) expected by Vista objExecute.
 */
export const getCinemaLicenseString = (cinema, cinemaId) => {
  const code =
    cinema?.cinemaLicenseNumber ||
    cinema?.websiteLicenseNumber ||
    CINEMA_LICENSE_MAP[cinemaId] ||
    "";
  if (!code) return "";
  return String(code).startsWith("WWW--") ? String(code) : `WWW--${code}`;
};

const escapeXmlText = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

/**
 * Extracts the order lines Vista needs for UpdateOrder from strOrderData XML.
 * @returns {Promise<Array<{ id: string, quantity: number, code: string }>>}
 */
export const parseOrderTickets = async (strOrderData) => {
  if (!strOrderData || typeof strOrderData !== "string") return [];
  try {
    const parsed = await parseStringPromise(strOrderData, { tagNameProcessors: [stripPrefix] });
    const root = parsed.OrderData || parsed[Object.keys(parsed)[0]];
    const ticketList = root?.Tickets?.[0]?.Ticket || [];
    return ticketList
      .map((t) => ({
        id: String(t.Id?.[0] ?? "").trim(),
        quantity: Number(t.Quantity?.[0]) || 1,
        code: String(t.Code?.[0] ?? "").trim(),
      }))
      .filter((t) => t.id);
  } catch (err) {
    console.warn("[parseOrderTickets] Could not parse strOrderData:", err.message);
    return [];
  }
};

/**
 * Builds the UpdateOrder XML (only Id + PriceEach, as per the Bigtree Remote API doc),
 * spreading ticketsTotalPaise across every seat so the lines sum exactly to the total.
 *
 * @returns {{ xml: string, appliedTotalPaise: number }}
 */
export const buildUpdateOrderXml = (orderTickets, ticketsTotalPaise) => {
  const seatCount = orderTickets.reduce((sum, t) => sum + t.quantity, 0);
  if (!seatCount) throw new Error("No ticket lines available for UpdateOrder");

  const basePaise = Math.floor(ticketsTotalPaise / seatCount);
  let remainder = ticketsTotalPaise - basePaise * seatCount;
  let appliedTotalPaise = 0;

  const lines = orderTickets.map((t) => {
    // PriceEach applies to every seat on the line, so a leftover paise can only go
    // to single-quantity lines; otherwise the total drifts by under 1 paise per seat.
    let priceEach = basePaise;
    if (remainder > 0 && t.quantity === 1) {
      priceEach += 1;
      remainder -= 1;
    }
    appliedTotalPaise += priceEach * t.quantity;
    return `<Ticket><Id>${escapeXmlText(t.id)}</Id><PriceEach>${priceEach}</PriceEach></Ticket>`;
  });

  return {
    xml: `<OrderData><Tickets>${lines.join("")}</Tickets></OrderData>`,
    appliedTotalPaise,
  };
};

const centralApiUrl = (method) => `${process.env.VISTA_URL}/api.asmx/${method}`;

// The central API (api.asmx) answers { Status: "1"|"0", msg, data }. On failure of the
// AddSeatsEx / UpdateOrder methods, data is { intException, strException }.
const readCentralFailure = (body) => ({
  intException: Number(body?.data?.intException ?? 0) || 0,
  strException: String(body?.data?.strException ?? body?.data ?? body?.msg ?? "unknown error"),
});

/**
 * True when the central API does not have the method yet (old api.asmx deployed). ASMX then
 * answers HTTP 500 "Unknown web method" or a 404, before anything reaches Vista.
 */
const isMissingCentralMethod = (err) => {
  const status = err?.response?.status;
  const body = typeof err?.response?.data === "string" ? err.response.data : "";
  return status === 404 || (status === 500 && /unknown web method|not valid/i.test(body));
};

/**
 * Changes ticket prices on an open Vista transaction through the central API's UpdateOrder
 * (VistaRemote blnUpdateOrder). Takes the UpdateOrder XML built by buildUpdateOrderXml and
 * sends its lines as "Id:PriceEach|Id:PriceEach": the central API rebuilds the XML, because
 * ASP.NET request validation rejects '<' in query strings.
 *
 * @param {Object} params
 * @param {string} params.cinemaId - The cinema ID (e.g. CN43)
 * @param {string} params.strTransId - Temporary transaction ID
 * @param {string} params.strOrderXml - <OrderData><Tickets><Ticket><Id/><PriceEach/></Ticket>...</Tickets></OrderData>
 * @returns {Promise<{ success: boolean, intException: number, strException: string }>}
 */
export const updateOrderService = async ({ cinemaId, strTransId, strOrderXml }) => {
  const parsed = await parseStringPromise(strOrderXml, { tagNameProcessors: [stripPrefix] });
  const tickets = parsed?.OrderData?.Tickets?.[0]?.Ticket || [];
  const strTicketPrices = tickets
    .map((t) => `${String(t.Id?.[0] ?? "").trim()}:${String(t.PriceEach?.[0] ?? "").trim()}`)
    .join("|");
  if (!strTicketPrices) {
    return { success: false, intException: -1, strException: "UpdateOrder XML has no ticket lines" };
  }

  console.log(`[updateOrderService] UpdateOrder for transId ${strTransId}: ${strTicketPrices}`);
  const response = await axios.get(centralApiUrl("UpdateOrder"), {
    params: { strCinemaId: cinemaId, strTransId, strTicketPrices },
    timeout: 30000,
  });

  if (String(response.data?.Status) === "1") {
    return { success: true, intException: 0, strException: "" };
  }
  return { success: false, ...readCentralFailure(response.data) };
};

/**
 * Adds seats through the central API's AddSeatsEx (VistaRemote blnAddSeatsEx). Same result
 * as the central AddSeats, plus strOrderData: the ticket line Ids that UpdateOrder needs to
 * push coupon prices to Vista.
 *
 * Returns { success, properties, orderTickets } on success. On failure returns
 * { success: false, seatsMayBeHeld, ... } — seatsMayBeHeld tells the caller whether the
 * transaction must be cancelled before anything else is tried on it.
 */
export const addSeatsExViaCentralApi = async ({ cinemaId, strTransId, lngSessionId, ticketTypeCode, quantity }) => {
  let response;
  try {
    response = await axios.get(centralApiUrl("AddSeatsEx"), {
      params: { CinemaId: cinemaId, strTransId, strSessId: lngSessionId, strType: ticketTypeCode, intQty: quantity },
      timeout: 30000,
    });
  } catch (err) {
    if (isMissingCentralMethod(err)) {
      // Nothing reached Vista: the caller can use the standard AddSeats on this transaction.
      return {
        success: false,
        seatsMayBeHeld: false,
        strException: "Central API has no AddSeatsEx method (deploy the updated api.asmx)",
      };
    }
    throw err;
  }

  const body = response.data || {};
  console.log(`[addSeatsExViaCentralApi] AddSeatsEx for transId ${strTransId}:`, {
    Status: body.Status,
    msg: body.msg,
    strOrderData: typeof body.data?.strOrderData === "string" ? body.data.strOrderData.slice(0, 500) : undefined,
  });

  if (String(body.Status) !== "1") {
    const failure = readCentralFailure(body);
    return {
      success: false,
      // Error 1 is "invalid command": the cinema's Vista does not support AddSeatsEx, so
      // nothing was held and the standard AddSeats can be used. For anything else the
      // caller must cancel the transaction (Vista may have held seats).
      seatsMayBeHeld: failure.intException !== 1,
      ...failure,
      rawData: JSON.stringify(body).slice(0, 2000),
    };
  }

  // Same property shape the central AddSeats returns (curTotal, curTicketsTotal, intBookId, ...).
  const { colA, ...properties } = body.data || {};
  const orderTickets = await parseOrderTickets(properties.strOrderData);
  const hasTotals = properties.curTicketsTotal !== undefined || properties.curTotal !== undefined;

  if (!hasTotals || orderTickets.length === 0) {
    return {
      success: false,
      seatsMayBeHeld: true,
      strException: `AddSeatsEx succeeded but response was missing ${!hasTotals ? "totals" : "ticket order lines"}`,
      rawData: JSON.stringify(body).slice(0, 2000),
    };
  }

  // Concessions Vista attaches automatically (e.g. mandatory 3D glasses) must be tendered at
  // commit. If the response omits curFoodTotal, derive it from the totals.
  if (properties.curFoodTotal === undefined && properties.curTotal !== undefined) {
    const derivedFood =
      (Number(properties.curTotal) || 0) -
      (Number(properties.curTicketsTotal) || 0) -
      (Number(properties.curBookingFee) || 0);
    properties.curFoodTotal = derivedFood > 0 ? Number(derivedFood.toFixed(2)) : 0;
  }

  return { success: true, properties, orderTickets };
};

/**
 * Service to execute SOAP blnContinueTrans call on a cinema's Vista web service.
 *
 * @param {Object} params
 * @param {string} params.cinemaId - The cinema ID (e.g. CN43)
 * @param {string} params.strTransId - Temporary transaction ID
 */
export const continueTransService = async ({ cinemaId, strTransId }) => {
  const cinema = await Cinema.findOne({ cinemaId });
  if (!cinema) {
    throw new Error(`Cinema with ID ${cinemaId} not found`);
  }

  const url = cinema.cinemaWebServiceUrl || cinema.cinemaWebServiceUrl2;
  if (!url) {
    throw new Error(`Cinema web service URL not configured for ${cinemaId}`);
  }

  const licenseString = getCinemaLicenseString(cinema, cinemaId);

  const soapEnvelope = `<?xml version="1.0" encoding="utf-8"?>
<soap:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">
  <soap:Body>
    <objExecute xmlns="http://www.bigtree.co.in">
      <strCommand>ContinueTrans</strCommand>
      <strParam1>${strTransId}</strParam1>
      <strParam2>${licenseString}</strParam2>
      <strParam3></strParam3>
      <strParam4></strParam4>
      <strParam5></strParam5>
      <strParam6></strParam6>
      <strParam7></strParam7>
      <strParam8></strParam8>
      <strParam9></strParam9>
      <strParam10></strParam10>
      <strParam11></strParam11>
      <strParam12></strParam12>
      <strParam13></strParam13>
      <strParam14></strParam14>
      <strParam15></strParam15>
    </objExecute>
  </soap:Body>
</soap:Envelope>`;

  console.log(`Sending ContinueTrans SOAP request to: ${url} for transId: ${strTransId}`);
  const response = await axios.post(url, soapEnvelope, {
    headers: {
      "Content-Type": "text/xml; charset=utf-8",
      SOAPAction: "http://www.bigtree.co.in/objExecute",
    },
    timeout: 30000,
  });

  const parsed = await parseStringPromise(response.data, {
    tagNameProcessors: [stripPrefix],
  });

  const body = parsed.Envelope.Body[0];
  const objExecuteResponse = body.objExecuteResponse[0];
  const objExecuteResult = objExecuteResponse.objExecuteResult[0];

  const blnSuccess = objExecuteResult.blnSuccess[0] === "true";
  const intException = parseInt(objExecuteResult.intException[0] || "0", 10);
  const strException = objExecuteResult.strException[0] || "";

  return {
    success: blnSuccess,
    intException,
    strException,
  };
};

/**
 * Cinemas where seats are added via AddSeatsEx and coupon prices are pushed to Vista with
 * UpdateOrder. Set VISTA_UPDATE_ORDER_CINEMAS to a comma-separated list (e.g. "CN04,CN21")
 * or "*" for all cinemas. Everywhere else the legacy flow is used: Vista keeps the full
 * price and the commit is tendered at that full price.
 */
export const isVistaUpdateOrderEnabled = (cinemaId) => {
  const raw = String(process.env.VISTA_UPDATE_ORDER_CINEMAS || "").trim();
  if (!raw || !cinemaId) return false;
  if (raw === "*") return true;
  return raw
    .split(",")
    .map((c) => c.trim().toUpperCase())
    .includes(String(cinemaId).trim().toUpperCase());
};
