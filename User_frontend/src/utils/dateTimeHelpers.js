import moment from "moment";

export const IST_OFFSET = "+05:30";

/**
 * Formats a show date/time in IST (+05:30) regardless of the client's local timezone.
 *
 * @param {string|Date|number} dateValue - UTC ISO string, Date, or timestamp.
 * @param {string} formatStr - Moment format string (default: "hh:mm A").
 * @returns {string} Formatted date/time string, or empty string if invalid/missing.
 */
export const formatShowDateTime = (dateValue, formatStr = "hh:mm A") => {
  if (!dateValue) return "";
  const parsed = moment(dateValue);
  if (!parsed.isValid()) return "";
  return parsed.utcOffset(IST_OFFSET).format(formatStr);
};
