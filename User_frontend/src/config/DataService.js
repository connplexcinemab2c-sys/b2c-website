import axios from "axios";

const isLocal =
  typeof window !== "undefined" &&
  (window.location.hostname === "localhost" ||
    window.location.hostname === "127.0.0.1");

const API_ENDPOINT = isLocal
  ? (import.meta.env.VITE_BASE_URL || "http://localhost:3020/api")
  : "https://backend.theconnplex.com/api";

export const IMAGES_API_ENDPOINT = isLocal
  ? (import.meta.env.VITE_IMAGE_URL || "http://localhost:3020/api/uploads")
  : "https://backend.theconnplex.com/api/uploads";

export const DataService = axios.create({
  baseURL: API_ENDPOINT,
  headers: {
    "X-Device-Type": "web",
  },
  timeout: 30000,
});

const apiGetHandler = (url, payload, auth) => {
  const config = auth ? { headers: { auth } } : {};
  if (payload) {
    return DataService.get(url + "/" + payload, config)
      .then((res) => {
        return res?.data;
      })
      .catch((err) => {
        return err?.response?.data;
      });
  } else {
    return DataService.get(url, config)
      .then((res) => {
        return res?.data;
      })
      .catch((err) => {
        return err?.response?.data;
      });
  }
};
const apiGetHandlerWithQuery = (url, payload, auth) => {
  const config = auth ? { headers: { auth } } : {};
  return DataService.get(url + payload, config)
    .then((res) => {
      return res?.data;
    })
    .catch((err) => {
      return err?.response?.data;
    });
};
const apiPostHandler = (url, payload, auth) => {
  const config = auth ? { headers: { auth } } : {};
  return DataService.post(url, payload, config)
    .then((res) => {
      return res?.data;
    })
    .catch((err) => {
      return err?.response?.data;
    });
};
const apiPostHandlerXml = (auth, url, payload) => {
  const headers = {
    "Content-Type": "application/xml",
    Accept: "application/xml",
    ...(auth ? { auth } : {}),
  };
  return DataService.post(url, payload, { headers })
    .then((res) => {
      return res?.data;
    })
    .catch((err) => {
      return err?.response?.data;
    });
};

export {
  apiGetHandler,
  apiPostHandler,
  apiPostHandlerXml,
  apiGetHandlerWithQuery,
};
