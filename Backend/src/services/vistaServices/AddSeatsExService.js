import axios from "axios";
import { parseStringPromise, Builder } from "xml2js";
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
 * Executes one objExecute command on a cinema's Vista web service.
 * Tries the relay first (cinema servers whitelist the relay IP) and goes direct only
 * when the relay itself is unreachable. A Vista-level failure is returned, never retried.
 *
 * @param {Object} cinema - Cinema document
 * @param {string} cmdName - objExecute command, e.g. "UpdateOrder"
 * @param {string[]} params - strParam1..strParamN values (XML values are sent as CDATA)
 */
export const executeCinemaCommand = async (cinema, cmdName, params = []) => {
  const targetUrl = cinema.cinemaWebServiceUrl || cinema.cinemaWebServiceUrl2;
  if (!targetUrl) {
    throw new Error(`Cinema web service URL not configured for ${cinema.cinemaId}`);
  }
  const relayUrl = process.env.VISTA_RELAY_URL || "http://14.194.50.141/relay.ashx";

  const paramXml = Array.from({ length: 15 }, (_, i) => {
    const raw = params[i] === undefined || params[i] === null ? "" : String(params[i]);
    const value = raw.trim().startsWith("<") ? `<![CDATA[${raw}]]>` : escapeXmlText(raw);
    return `      <strParam${i + 1}>${value}</strParam${i + 1}>`;
  }).join("\n");

  const soapEnvelope = `<?xml version="1.0" encoding="utf-8"?>
<soap:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">
  <soap:Body>
    <objExecute xmlns="http://www.bigtree.co.in">
      <strCommand>${cmdName}</strCommand>
${paramXml}
    </objExecute>
  </soap:Body>
</soap:Envelope>`;

  const post = (url) =>
    axios.post(url, soapEnvelope, {
      headers: {
        "Content-Type": "text/xml; charset=utf-8",
        SOAPAction: "http://www.bigtree.co.in/objExecute",
      },
      timeout: 30000,
    });

  let response;
  if (relayUrl) {
    try {
      response = await post(`${relayUrl}?target=${encodeURIComponent(targetUrl)}`);
    } catch (relayErr) {
      // Only a transport failure reaches here; the command never ran, so going direct is safe.
      if (relayErr.response) throw relayErr;
      console.warn(`[Vista ${cmdName}] Relay unreachable (${relayErr.message}), trying direct...`);
      response = await post(targetUrl);
    }
  } else {
    response = await post(targetUrl);
  }

  const parsed = await parseStringPromise(response.data, { tagNameProcessors: [stripPrefix] });
  const result = parsed.Envelope.Body[0].objExecuteResponse[0].objExecuteResult[0];

  const strData = result.strData ? result.strData[0] : "";
  return {
    success: result.blnSuccess?.[0] === "true",
    intException: parseInt(result.intException?.[0] || "0", 10),
    strException: result.strException?.[0] || "",
    strData: typeof strData === "string" ? strData : "",
  };
};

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

/**
 * Service to execute SOAP UpdateOrder call on a cinema's Vista web service.
 * Signature at the cinema: udsUpdateOrder(String strTransId, String strOrderData, String strLicense)
 *
 * @param {Object} params
 * @param {string} params.cinemaId - The cinema ID (e.g. CN43)
 * @param {string} params.strTransId - Temporary transaction ID
 * @param {string} params.strOrderXml - <OrderData><Tickets><Ticket><Id/><PriceEach/></Ticket>...</Tickets></OrderData>
 */
export const updateOrderService = async ({ cinemaId, strTransId, strOrderXml }) => {
  const cinema = await Cinema.findOne({ cinemaId });
  if (!cinema) {
    throw new Error(`Cinema with ID ${cinemaId} not found`);
  }
  const licenseString = getCinemaLicenseString(cinema, cinemaId);
  console.log(`[updateOrderService] UpdateOrder for transId ${strTransId}: ${strOrderXml}`);
  return executeCinemaCommand(cinema, "UpdateOrder", [strTransId, strOrderXml, licenseString]);
};

const INVALID_COMMAND_CODES = new Set([1, -45]);
const isInvalidCommand = (res) =>
  INVALID_COMMAND_CODES.has(res?.intException) || /invalid command/i.test(res?.strException || "");

// bgProperty names (upper case on the wire) -> the keys the central AddSeats API uses.
const BG_PROPERTY_KEYS = Object.fromEntries(
  [
    "intMaxAvail", "intSeatsAvail", "curTicketsTotal", "curTicketsTax", "curFoodTotal", "curFoodTax",
    "curBookingFee", "curBookingFeeTax", "curTotal", "curTotalTax",
    "curTicketsTax1", "curTicketsTax2", "curTicketsTax3", "curTicketsTax4",
    "curFoodTax1", "curFoodTax2", "curFoodTax3", "curFoodTax4",
    "strSeatDataEx", "strSeatInfo", "intBookId", "lngAuditNumber", "strBookId", "strOrderData",
  ].map((k) => [k.toUpperCase(), k])
);

/**
 * Parses the strData returned by AddSeatsEx into the same property shape the central
 * AddSeats API returns (curTotal, curTicketsTotal, intBookId, ...) plus strOrderData.
 */
const parseAddSeatsExData = async (strData) => {
  const properties = {};
  if (!strData) return properties;

  const parsed = await parseStringPromise(strData, { tagNameProcessors: [stripPrefix] });
  const rootKey = Object.keys(parsed)[0];
  const root = parsed[rootKey];

  // Cinema services answer as <bgData><bgProperty Name="CURTOTAL" Type="Single" Value="250"/>...
  if (/^bgdata$/i.test(rootKey)) {
    for (const prop of root?.bgProperty || []) {
      const name = String(prop?.$?.Name || "").trim();
      if (!name) continue;
      const key = BG_PROPERTY_KEYS[name.toUpperCase()] || name;
      // Kept as strings, like the central AddSeats API returns them.
      properties[key] = String(prop.$.Value ?? "");
    }
    return properties;
  }

  if (/^orderdata$/i.test(rootKey)) {
    // strData is the order XML itself
    properties.strOrderData = strData;
    return properties;
  }

  for (const key of Object.keys(root || {})) {
    if (key === "$") continue;
    const val = Array.isArray(root[key]) ? root[key][0] : root[key];
    if (/^strorderdata$/i.test(key)) {
      // Either an escaped XML string or a nested OrderData element
      properties.strOrderData =
        typeof val === "string"
          ? val
          : new Builder({ headless: true, rootName: "OrderData" }).buildObject(val?.OrderData?.[0] || val);
    } else if (/^orderdata$/i.test(key) && typeof val === "object") {
      properties.strOrderData = new Builder({ headless: true, rootName: "OrderData" }).buildObject(val);
    } else {
      properties[key] = typeof val === "object" && val !== null && "_" in val ? val._ : val;
    }
  }
  return properties;
};

/**
 * Adds seats directly on the cinema with blnOrderXml=true (the web-service equivalent of
 * blnAddSeatsEx) so the order carries the strOrderData (real ticket line Ids) that
 * UpdateOrder needs for discounts.
 *
 * Returns { success, properties, orderTickets } on success. On failure returns
 * { success: false, seatsMayBeHeld, ... } — seatsMayBeHeld tells the caller whether the
 * transaction must be cancelled before anything else is tried on it.
 */
export const addSeatsExViaCinema = async ({ cinemaId, strTransId, lngSessionId, ticketTypeCode, quantity }) => {
  const cinema = await Cinema.findOne({ cinemaId });
  if (!cinema) {
    throw new Error(`Cinema with ID ${cinemaId} not found`);
  }
  const licenseString = getCinemaLicenseString(cinema, cinemaId);

  // Signature reported by the cinema service itself:
  //   udsAddSeats(strTransId, intSessId, strTypeCode, intQty, strUserSelectedSeating,
  //               strLicense, blnIsPaid, blnOrderXml, blnVariablePrice, strAmount)
  // This is how the cinema runs blnAddSeatsEx: with blnOrderXml=true, strTypeCode carries the
  // order XML from the Remote API doc instead of a bare ticket-type code, and Vista then sets
  // strOrderData (the ticket line Ids UpdateOrder needs). A bare code gives a plain AddSeats.
  const orderXml =
    `<Order><Tickets><Ticket><TicketTypeCode>${escapeXmlText(ticketTypeCode)}</TicketTypeCode>` +
    `<Quantity>${Number(quantity) || 1}</Quantity><Price>-1</Price></Ticket></Tickets></Order>`;
  const params = [strTransId, lngSessionId, orderXml, quantity, "false", licenseString, "false", "true", "false", ""];
  const res = await executeCinemaCommand(cinema, "AddSeats", params);
  console.log(`[addSeatsExViaCinema] AddSeats(orderXml) for transId ${strTransId}:`, {
    success: res.success,
    intException: res.intException,
    strException: res.strException?.slice(0, 300),
    strData: res.strData?.slice(0, 500),
  });

  if (!res.success) {
    return {
      success: false,
      // Only an unknown command is guaranteed to have done nothing in Vista; the central
      // AddSeats may then be tried on the same transaction. For anything else the caller
      // must cancel the transaction (Vista may still be processing it).
      seatsMayBeHeld: !isInvalidCommand(res),
      intException: res.intException,
      strException: res.strException,
      rawData: res.strData?.slice(0, 2000),
    };
  }

  let properties = {};
  try {
    properties = await parseAddSeatsExData(res.strData);
  } catch (err) {
    console.warn("[addSeatsExViaCinema] Could not parse strData:", err.message);
  }
  const orderTickets = await parseOrderTickets(properties.strOrderData);
  const hasTotals = properties.curTicketsTotal !== undefined || properties.curTotal !== undefined;

  if (!hasTotals || orderTickets.length === 0) {
    return {
      success: false,
      seatsMayBeHeld: true,
      strException: `AddSeats(orderXml) succeeded but response was missing ${!hasTotals ? "totals" : "ticket order lines"}`,
      rawData: res.strData?.slice(0, 2000),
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
