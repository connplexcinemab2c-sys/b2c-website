import Movie from "../models/Movies.js";

const CURATED_STRING_FIELDS = [
  "poster",
  "youtubeVideoUrl",
  "movieCategory",
  "movieType",
  "director",
];

const CURATED_ARRAY_FIELDS = ["starCast", "crew", "images"];

const CURATED_SCALAR_FIELDS = [
  "releseDate",
  "bookingOpeningDate",
  "rating",
  "likes",
  "trending",
  "topFour",
  "convenienceFees",
  "convenienceGST",
];

/**
 * Extracts the cinema-independent film suffix (e.g. "HO00001522" from "CN43HO00001522").
 */
export const getFilmSuffix = (filmCode) => {
  const cleaned = String(filmCode || "").trim().toUpperCase();
  return cleaned.length > 4 ? cleaned.slice(4) : "";
};

/**
 * Builds a lookup Map of filmCode suffix -> best mapped Movie template (already has uniqueFilmCode).
 * Prefers templates that also have a poster and were updated most recently.
 */
export const buildMappedMovieTemplateMap = async (filmCodes = []) => {
  const suffixes = [...new Set(filmCodes.map(getFilmSuffix).filter(Boolean))];
  const templateMap = new Map();
  if (!suffixes.length) return templateMap;

  const escapedSuffixes = suffixes.map((s) =>
    s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  );
  const suffixRegex = new RegExp(`(${escapedSuffixes.join("|")})$`, "i");

  const mappedMovies = await Movie.find(
    {
      deletedStatus: 0,
      uniqueFilmCode: { $exists: true, $nin: [null, ""] },
      filmCode: { $regex: suffixRegex },
    },
    {
      filmCode: 1,
      uniqueFilmCode: 1,
      poster: 1,
      youtubeVideoUrl: 1,
      movieCategory: 1,
      movieType: 1,
      director: 1,
      releseDate: 1,
      bookingOpeningDate: 1,
      starCast: 1,
      crew: 1,
      images: 1,
      rating: 1,
      likes: 1,
      trending: 1,
      topFour: 1,
      convenienceFees: 1,
      convenienceGST: 1,
      updatedAt: 1,
    }
  )
    .sort({ updatedAt: -1 })
    .lean();

  for (const doc of mappedMovies) {
    const suffix = getFilmSuffix(doc.filmCode);
    if (!suffix) continue;
    const prev = templateMap.get(suffix);
    if (!prev || (!prev.poster && doc.poster)) {
      templateMap.set(suffix, doc);
    }
  }

  return templateMap;
};

/**
 * Applies inherited uniqueFilmCode and curated metadata from a mapped sibling Movie
 * onto a new or still-unmapped Movie payload without overwriting already-curated fields.
 */
export const applyInheritedMovieMetadata = (
  targetPayload,
  existingMovie,
  template
) => {
  if (!template?.uniqueFilmCode) return targetPayload;

  if (!existingMovie || !existingMovie.uniqueFilmCode) {
    targetPayload.uniqueFilmCode = template.uniqueFilmCode;
  }

  for (const field of CURATED_STRING_FIELDS) {
    const existingVal = existingMovie?.[field];
    const templateVal = template[field];
    if ((!existingMovie || !existingVal) && templateVal) {
      targetPayload[field] = templateVal;
    }
  }

  for (const field of CURATED_ARRAY_FIELDS) {
    const existingVal = existingMovie?.[field];
    const templateVal = template[field];
    if (
      (!existingMovie || !Array.isArray(existingVal) || !existingVal.length) &&
      Array.isArray(templateVal) &&
      templateVal.length > 0
    ) {
      targetPayload[field] = templateVal;
    }
  }

  if (!existingMovie) {
    for (const field of CURATED_SCALAR_FIELDS) {
      if (template[field] !== undefined && template[field] !== null) {
        targetPayload[field] = template[field];
      }
    }
  }

  return targetPayload;
};
