import React, { useEffect, useRef, useState } from "react";
import Index from "../../../Index";
import PagesIndex from "../../../PagesIndex";
import { appendUtmToParams, getStoredUtm } from "../../../../utils/utmTracker";

let isCoupleSeats = false;

// Utility Functions
function charCode(rowID) {
  return rowID.charCodeAt(0);
}
function isPrevRowValid(currRowID, prevRowID) {
  const currCode = charCode(currRowID);
  const prevCode = charCode(prevRowID);
  return (
    prevCode === currCode ||
    prevCode === currCode - 1 ||
    prevCode === currCode + 1
  );
}

function checkAndSortArray(arr) {
  try {
    console.log(arr, ":arr");
    let shouldSort = false;

    for (let i = 1; i < arr.length; i++) {
      const prevRowID = arr[i - 1].rowData.strRowPhyID;
      const currRowID = arr[i].rowData.strRowPhyID;

      if (!isPrevRowValid(currRowID, prevRowID)) {
        shouldSort = true;
        break;
      }
    }

    if (shouldSort) {
      const firstRowID = arr[0].rowData.strRowPhyID;
      arr.sort((a, b) => {
        const aID = a.rowData.strRowPhyID;
        const bID = b.rowData.strRowPhyID;
        console.log("firstRowID", firstRowID);

        if (firstRowID !== "A") {
          return aID.localeCompare(bID);
        } else {
          return bID.localeCompare(aID);
        }
      });
    }

    return arr;
  } catch (error) {
    console.log(error, 5333);
  }
}
//End

function SeatManagement() {
  const dispatch = PagesIndex.useDispatch();
  const navigate = PagesIndex.useNavigate();
  const location = PagesIndex.useLocation();
  const { isLoggedIn, region, userToken } = PagesIndex.useSelector(
    (state) => state.UserReducer
  );
  const movieId = new URLSearchParams(location.search).get("mId");
  const regionId = new URLSearchParams(location.search).get("rId");
  const [seatLayout, setSeatLayout] = useState([]);
  const [selectedSeatArea, setSelectedSeatArea] = useState("");
  const [selectedSeatAreaPrice, setSelectedSeatAreaPrice] = useState(0);
  const [selectedPrice, setSelectedPrice] = useState(0);
  const [selectedPriceExcludingTax, setSelectedPriceExcludingTax] = useState(0);
  const [selectedSeats, setSelectedSeats] = useState([]);
  const [showTimingsData, setShowTimingsData] = useState([]);
  const [selectedShowTiming, setSelectedShowTiming] = useState(
    location.state?.show_Time
  );

  const [selectedSessionId, setSelectedSessionId] = useState(
    location.state?.sessionId || ""
  );
  const [pGroupCode, setPGroupCode] = useState(
    location.state?.pGroupCode || ""
  );
  const [showId, setShowId] = useState("");
  const [movieData, setMovieData] = useState({});
  const [cinemaData, setCinemaData] = useState({});
  const [areaPriceDetailsList, setAreaPriceDetailsList] = useState([]);
  const [selectedAreaData, setSelectedAreaData] = useState({});
  const [openTerms, setOpenTerms] = useState(false);
  const [openWarning, setOpenWarning] = useState(false);
  const [seatDetails, setSeatDetails] = useState([]);
  const [tax1, setTax1] = useState(0);
  const [tax2, setTax2] = useState(0);
  const [tax3, setTax3] = useState(0);
  const [tax4, setTax4] = useState(0);
  const [convenienceFees, setConvenienceFees] = useState(0);
  const [toggle, setToggle] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [seatLayoutError, setSeatLayoutError] = useState("");
  const seatRequestSeqRef = useRef(0);
  const signInOpen = () => {
    setToggle(true);
  };
  const signInClose = () => setToggle(false);
  const handleCloseWarning = () => setOpenWarning(false);
  const handleTermsOpen = () => setOpenTerms(true);
  const handleTermsClose = () => setOpenTerms(false);

  const [open, setOpen] = useState(false);

  const handleTooltipClose = () => {
    setOpen(false);
  };

  const handleTooltipOpen = () => {
    setOpen(true);
  };

  console.log(selectedSeats, "selectedSeats");
  useEffect(() => {
    if (regionId !== region?._id)
      // navigate({
      //   pathname: `/movie-details`,
      //   search: PagesIndex?.createSearchParams({
      //     mId: movieId,
      //     rId: region?._id,
      //   }).toString(),
      // });
      navigate("/");
  }, [region]);
  useEffect(() => {
    if (location.state) {
      getShowTimingsByCinemaAndMovie();
    } else {
      navigate(
        {
          pathname: `/movie-details`,
          search: PagesIndex?.createSearchParams(
            appendUtmToParams({
              mId: movieId,
              rId: regionId,
            })
          ).toString(),
        },
        { replace: true }
      );
    }
    return () => {
      window.history.replaceState({}, document.title);
    };
  }, []);
  useEffect(() => {
    if (location.state?.cId && location.state?.c_Id) {
      if (selectedSessionId) {
        setSelectedPrice(0);
        setSelectedPriceExcludingTax(0);
        setTax1(0);
        setTax2(0);
        setTax3(0);
        setTax4(0);
        setSelectedSeats([]);
        setSeatDetails([]);
        setConvenienceFees(0);
        setSelectedSeatAreaPrice(0);
        setIsLoading(true);
        const activePGroupCode =
          pGroupCode ||
          showTimingsData?.find(
            (s) => String(s.sessionId) === String(selectedSessionId)
          )?.pGroupCode ||
          location.state?.pGroupCode;
        // Wait for getShowTimingsByCinemaAndMovie() if pGroupCode is not known yet
        if (activePGroupCode) {
          getSeatLayout(activePGroupCode, selectedSessionId);
        }
      }
    } else {
      navigate({
        pathname: `/movie-details`,
        search: PagesIndex?.createSearchParams(
          appendUtmToParams({
            mId: movieId,
            rId: regionId,
          })
        ).toString(),
      });
    }
  }, [selectedSessionId]);
  const getShowTimingsByCinemaAndMovie = () => {
    dispatch(PagesIndex.showLoader());
    setSeatLayoutError("");
    const urlEncoded = new URLSearchParams();
    urlEncoded.append(
      "id",
      `${location.state.c_Id}|${location.state?.showDate}|${movieId}`
    );
    PagesIndex.apiPostHandler(
      PagesIndex.Api.GET_SHOW_TIMINGS_BY_CINEMA_MOVIE,
      urlEncoded
    )
      .then((res) => {
        if (!res || !Array.isArray(res.data) || res.data.length === 0) {
          setSeatLayout([]);
          setSeatLayoutError("Show timings are unavailable for this selection. Please tap Retry or pick another showtime.");
          setIsLoading(false);
          return;
        }
        const shows = [];
        res.data.map((item) => {
          const objData = {
            sessionRealShow: item?.sessionRealShow,
            sessionId: item?.sessionId,
            screenName: item?.screenName,
            pGroupCode: item?.pGroupCode,
            sessionAdditionalData: item?.sessionAdditionalData,
            _id: item?._id,
            areas: item?.areas || [],
          };
          const showMs = item?.sessionRealShow ? new Date(item.sessionRealShow).getTime() : NaN;
          if (!Number.isNaN(showMs) && showMs > Date.now()) {
            shows.push(objData);
          }
          return false;
        });
        setShowTimingsData(shows);
        setMovieData(res.movie || {});
        setCinemaData(res.cinema || {});
        const selectedShow =
          (location.state?.sessionId &&
            res.data.find(
              (data) => String(data?.sessionId) === String(location.state.sessionId)
            )) ||
          res.data.find(
            (data) =>
              PagesIndex.formatShowDateTime(data?.sessionRealShow, "hh:mm A") ===
              location.state?.show_Time
          ) ||
          shows[0] ||
          res.data[0];

        const matchedSessionId = selectedShow?.sessionId || location.state?.sessionId;
        const matchedPGroupCode = selectedShow?.pGroupCode || location.state?.pGroupCode;
        const matchedShowId = selectedShow?._id || location.state?.showId;

        setSelectedSessionId(matchedSessionId);
        setPGroupCode(matchedPGroupCode || "");
        setShowId(matchedShowId);
        if (selectedShow?.sessionRealShow) {
          setSelectedShowTiming(
            PagesIndex.formatShowDateTime(selectedShow.sessionRealShow, "hh:mm A")
          );
        }
        if (matchedSessionId && matchedPGroupCode) {
          getSeatLayout(matchedPGroupCode, matchedSessionId);
        } else {
          setSeatLayout([]);
          setSeatLayoutError("Seat pricing is currently unavailable for this show. Please tap Retry.");
          setIsLoading(false);
        }
      })
      .catch(() => {
        setSeatLayout([]);
        setSeatLayoutError("Failed to load show details. Please tap Retry.");
        setIsLoading(false);
      })
      .finally(() => {
        dispatch(PagesIndex.hideLoader());
      });
  };
  const getSeatLayout = (customPGroupCode, customSessionId) => {
    const targetSessionId = customSessionId || selectedSessionId || location.state?.sessionId;
    if (!targetSessionId || !location.state?.cId) return;
    const reqId = ++seatRequestSeqRef.current;
    setSeatLayoutError("");
    dispatch(PagesIndex.showLoader());
    PagesIndex.apiGetHandler(
      PagesIndex.Api.GET_SEAT_LAYOUT,
      `${location.state.cId}/${targetSessionId}`
    ).then((res) => {
      if (reqId !== seatRequestSeqRef.current) return;
      const rawRows = res?.data?.data;
      if (res?.status === 200 && Array.isArray(rawRows) && rawRows.length > 0) {
        const sortedArray = checkAndSortArray(rawRows);
        if (Array.isArray(sortedArray) && sortedArray.length > 0) {
          getAreaPriceList(sortedArray, customPGroupCode, reqId, targetSessionId);
        } else {
          const errMsg = "Seat layout is currently unavailable. Please try again.";
          setSeatLayout([]);
          setSeatLayoutError(errMsg);
          setIsLoading(false);
        }
      } else {
        const errMsg =
          (typeof res?.message === "string" && res.message !== "[]" && res.message) ||
          "Failed to load seat layout. Please try again.";
        setSeatLayout([]);
        setSeatLayoutError(errMsg);
        PagesIndex.toast.error(errMsg);
        setIsLoading(false);
      }

      dispatch(PagesIndex.hideLoader());
    }).catch(() => {
      if (reqId !== seatRequestSeqRef.current) return;
      const errMsg = "Failed to load seat layout. Please try again.";
      setSeatLayout([]);
      setSeatLayoutError(errMsg);
      PagesIndex.toast.error(errMsg);
      dispatch(PagesIndex.hideLoader());
      setIsLoading(false);
    });
  };
  const getAreaPriceList = (seatLayout, customPGroupCode, reqId, targetSessionId) => {
    const sessId = targetSessionId || selectedSessionId;
    const activePGroupCode =
      customPGroupCode ||
      pGroupCode ||
      showTimingsData?.find((s) => String(s.sessionId) === String(sessId))?.pGroupCode ||
      location.state?.pGroupCode;
    if (!activePGroupCode) {
      // Show timings are still loading; don't flash a premature error
      return;
    }
    PagesIndex.apiGetHandler(
      PagesIndex.Api.GET_PRICE_DETAILS_LIST,
      `${activePGroupCode}/${location.state?.cId}`
    ).then((res) => {
      if (reqId && reqId !== seatRequestSeqRef.current) return;
      if (res?.status === 200) {
        setAreaPriceDetailsList(res.data);
        const modified = modifyData(seatLayout, res.data);
        setSeatLayout(modified);
        if (!modified || modified.length === 0) {
          setSeatLayoutError("No seats could be displayed for this show. Please try another showtime.");
        }
      } else {
        const errMsg = res?.message || "Failed to load seat prices";
        setSeatLayoutError(errMsg);
        setIsLoading(false);
        PagesIndex.toast.error(errMsg);
      }
    }).catch(() => {
      if (reqId && reqId !== seatRequestSeqRef.current) return;
      const errMsg = "Failed to load seat prices";
      setSeatLayoutError(errMsg);
      setIsLoading(false);
      PagesIndex.toast.error(errMsg);
    });
  };
  const modifyData = (seatLayout, areaPriceData) => {
    let modifiedData = [];
    if (!Array.isArray(seatLayout) || seatLayout.length === 0) {
      setIsLoading(false);
      return [];
    }
    seatLayout.map((seatData, index) => {
      if (!seatData?.colData?.strAreaCode || !seatData?.rowData?.strRowPhyID) {
        return false;
      }
      let area = areaPriceData?.find((item) => {
        return item?.areaCatCode === seatData.colData.strAreaCode;
      });
      if (!modifiedData[seatData.colData.strAreaCode])
        modifiedData[seatData.colData.strAreaCode] = {
          ...seatData.colData,
          area_price: area?.currentPrice,
          pricePackage: area?.pricePackage,
          priceTax1:
            area?.pricePackage == "Y" ? area?.priceTax1 / 100 : area?.priceTax1,
          priceTax2:
            area?.pricePackage == "Y" ? area?.priceTax2 / 100 : area?.priceTax2,
          priceTax3: area?.priceTax3,
          priceTax4: area?.priceTax4,
          rowData: [],
        };

      if (index === 0) modifiedData[seatData.colData.strAreaCode].rowData = [];
      modifiedData[seatData.colData.strAreaCode].rowData[
        seatData.rowData.strRowPhyID
      ] = seatData.rowData;

      return false;
    });

    seatLayout.map((seatData, index) => {
      if (!seatData?.colData?.strAreaCode || !seatData?.rowData?.strRowPhyID) {
        return false;
      }
      if (
        !modifiedData[seatData.colData.strAreaCode].rowData[
          seatData.rowData.strRowPhyID
        ].seatData
      )
        modifiedData[seatData.colData.strAreaCode].rowData[
          seatData.rowData.strRowPhyID
        ].seatData = [];

      modifiedData[seatData.colData.strAreaCode].rowData[
        seatData.rowData.strRowPhyID
      ].seatData[index] = seatData.seatData;
      return false;
    });
    let actualData = [];
    for (let key in modifiedData) {
      let actualRowData = [];
      for (let key2 in modifiedData[key].rowData) {
        let actualSeatData = [];
        for (let key3 in modifiedData[key].rowData[key2].seatData) {
          actualSeatData.unshift(
            modifiedData[key].rowData[key2].seatData[key3]
          );
        }
        modifiedData[key].rowData[key2].seatData = actualSeatData;
        actualRowData.unshift(modifiedData[key].rowData[key2]);
      }
      modifiedData[key].rowData = actualRowData;
      actualData.unshift(modifiedData[key]);
    }
    setIsLoading(false);
    return actualData;
  };
  const parseCoord = (coordStr, area) => {
    const [rIdStr, sNumStr] = coordStr.split(",");
    const rId = parseInt(rIdStr, 10);
    const sNum = parseInt(sNumStr, 10);

    const rowIdx = area.rowData.findIndex((r) => r.intGridRowID === rId);
    if (rowIdx === -1) return null;

    const seatIdx = area.rowData[rowIdx].seatData.findIndex((s) => s.intGridSeatNum === sNum);
    if (seatIdx === -1) return null;

    return { rowIdx, seatIdx };
  };

  const getSeatsToSelect = (index1, index2, index3) => {
    const area = seatLayout[index1];
    const seats = [];

    if (area.strGroupSeatsData) {
      const rowId = area.rowData[index2]?.intGridRowID;
      const seatNum = area.rowData[index2]?.seatData[index3]?.intGridSeatNum;
      if (rowId !== undefined && seatNum !== undefined) {
        const coord = `${rowId},${seatNum}`;
        const pairs = area.strGroupSeatsData.split(":");
        let pairedSeat = null;
        for (const pair of pairs) {
          const coords = pair.split("-");
          if (coords.length === 2) {
            if (coords[0] === coord) {
              pairedSeat = parseCoord(coords[1], area);
              break;
            } else if (coords[1] === coord) {
              pairedSeat = parseCoord(coords[0], area);
              break;
            }
          }
        }
        if (pairedSeat) {
          seats.push({ index2, index3 });
          seats.push({ index2: pairedSeat.rowIdx, index3: pairedSeat.seatIdx });
          return seats;
        }
      }
    }

    area.rowData[index2].seatData.forEach((data, idx) => {
      if (
        area.rowData[index2].seatData[index3]?.strSeatNumber ===
        area.rowData[index2].seatData[idx]?.strSeatNumber
      ) {
        seats.push({ index2, index3: idx });
      }
    });

    return seats;
  };

  const handleSeatSelection = async (index1, index2, index3) => {
    const selectedArea = areaPriceDetailsList?.find(
      (item) => String(item?.areaCatCode) === String(seatLayout[index1].strAreaCode)
    );
    if (
      seatLayout[index1]?.rowData[index2]?.seatData[index3]?.strSeatStatus ===
      "0"
    ) {
      const seatsToSelect = getSeatsToSelect(index1, index2, index3);
      const availableSeats = seatsToSelect.filter(
        (s) => seatLayout[index1].rowData[s.index2].seatData[s.index3].strSeatStatus === "0"
      );

      if (seatsToSelect.length > 1 && availableSeats.length !== seatsToSelect.length) {
        PagesIndex.toast.error("Both seats of the couple lounger must be available to select.");
        return;
      }

      setSelectedAreaData(selectedArea);
      if (seatLayout[index1].strGroupSeatsData) {
        isCoupleSeats = true;
        setSelectedSeatAreaPrice(
          seatLayout[index1].area_price -
            seatLayout[index1].priceTax1 -
            seatLayout[index1].priceTax2
        );
      } else {
        console.log(":Himanshu aaaa");

        setSelectedSeatAreaPrice(
          seatLayout[index1].area_price -
            seatLayout[index1].priceTax1 -
            seatLayout[index1].priceTax2
        );

      }
      handleChangeArea(index1, index2, index3);

      if (selectedSeats.length + availableSeats.length <= 10) {
        handleSeatSelect(index1, index2, index3);
        setSelectedSeatArea(seatLayout[index1].strAreaDesc);
      } else {
        setOpenWarning(true);
      }
    } else if (
      seatLayout[index1]?.rowData[index2]?.seatData[index3]?.strSeatStatus ===
      "-1"
    ) {
      handleSeatDeSelect(index1, index2, index3);
    }
  };
  // Function to handle seat selection from seta layout
  const handleSeatSelect = (index1, index2, index3) => {
    if (
      seatLayout[index1].rowData[index2].seatData[index3].strSeatStatus === "0"
    ) {
      const seatsToSelect = getSeatsToSelect(index1, index2, index3);
      const availableSeats = seatsToSelect.filter(
        (s) => seatLayout[index1].rowData[s.index2].seatData[s.index3].strSeatStatus === "0"
      );

      availableSeats.forEach((s) => {
        const i2 = s.index2;
        const i3 = s.index3;

        setConvenienceFees((prev) => prev + cinemaData?.convenienceFees);
        setSeatLayout((e) => {
          let arr = [...e];
          arr[index1].rowData[i2].seatData[i3].strSeatStatus = "-1";
          return arr;
        });
        setSelectedSeats((prev) => [
          ...prev,
          `${seatLayout[index1].rowData[i2].strRowPhyID}${seatLayout[index1].rowData[i2].seatData[i3].strSeatNumber}`,
        ]);
        setSeatDetails((prev) => [
          ...prev,
          {
            areaCode: seatLayout[index1].strAreaCode,
            areaNumber: seatLayout[index1].strAreaNum,
            SeatRowId: seatLayout[index1].rowData[i2].intGridRowID,
            seatNumber:
              seatLayout[index1].rowData[i2].seatData[i3].intGridSeatNum,
            strAreaDesc: seatLayout[index1].strAreaDesc,
          },
        ]);

        setSelectedPriceExcludingTax((prev) => {
          let value =
            prev +
            seatLayout[index1].area_price -
            seatLayout[index1].priceTax1 -
            seatLayout[index1].priceTax2;
          return value;
        });

        setSelectedPrice((prev) => {
          let value = prev + seatLayout[index1].area_price;
          return value;
        });
        setTax1((prev) => {
          let value = prev + seatLayout[index1].priceTax1;
          return value;
        });
        setTax2((prev) => {
          let value = prev + seatLayout[index1].priceTax2;
          return value;
        });
        setTax3((prev) => {
          let value = prev + seatLayout[index1].priceTax3;
          return value;
        });
        setTax4((prev) => {
          let value = prev + seatLayout[index1].priceTax4;
          return value;
        });
      });
    }
  };
  // Function to deselect the selected seats from seat layout
  const handleSeatDeSelect = (index1, index2, index3) => {
    if (
      seatLayout[index1].rowData[index2].seatData[index3].strSeatStatus === "-1"
    ) {
      const seatsToDeselect = getSeatsToSelect(index1, index2, index3);
      const selectedSeatsToDeselect = seatsToDeselect.filter(
        (s) => seatLayout[index1].rowData[s.index2].seatData[s.index3].strSeatStatus === "-1"
      );

      selectedSeatsToDeselect.forEach((s) => {
        const i2 = s.index2;
        const i3 = s.index3;

        setConvenienceFees((prev) => prev - cinemaData?.convenienceFees);
        setSeatLayout((e) => {
          let arr = [...e];
          arr[index1].rowData[i2].seatData[i3].strSeatStatus = "0";
          return arr;
        });
        setSelectedSeats((prev) => {
          const arr = prev.filter(function (item) {
            return (
              item !==
              `${seatLayout[index1].rowData[i2].strRowPhyID}${seatLayout[index1].rowData[i2].seatData[i3].strSeatNumber}`
            );
          });
          return arr;
        });

        setSeatDetails((prev) => {
          const arr = prev.filter((item) => {
            return (
              item.SeatRowId !==
                seatLayout[index1].rowData[i2].intGridRowID ||
              item.seatNumber !==
                seatLayout[index1].rowData[i2].seatData[i3]
                  .intGridSeatNum
            );
          });

          return arr;
        });

        setSelectedPriceExcludingTax((prev) => {
          let value =
            prev -
            seatLayout[index1].area_price +
            seatLayout[index1].priceTax1 +
            seatLayout[index1].priceTax2;
          return value < 0 ? 0 : value;
        });
        setSelectedPrice((prev) => {
          let value = prev - seatLayout[index1].area_price;
          return value;
        });
        setTax1((prev) => {
          let value = prev - seatLayout[index1].priceTax1;
          return value;
        });
        setTax2((prev) => {
          let value = prev - seatLayout[index1].priceTax2;
          return value;
        });
        setTax3((prev) => {
          let value = prev - seatLayout[index1].priceTax3;
          return value;
        });
        setTax4((prev) => {
          let value = prev - seatLayout[index1].priceTax4;
          return value;
        });
      });
    }
  };
  // Function for handling area change in seat layout
  const handleChangeArea = (index1, index2, index3) => {
    if (seatLayout[index1].strAreaDesc !== selectedSeatArea) {
      setSelectedPrice(0);
      setSelectedPriceExcludingTax(0);
      setTax1(0);
      setTax2(0);
      setTax3(0);
      setTax4(0);
      setSelectedSeats([]);
      setSeatDetails([]);
      setConvenienceFees(0);
      setSeatLayout((e) => {
        let arr = [...e];
        arr.forEach((item, index01) => {
          item.rowData.map((rows, index02) => {
            rows.seatData.map((seats, index03) => {
              if (
                arr[index01].rowData[index02].seatData[index03]
                  .strSeatStatus === "-1"
              ) {
                arr[index01].rowData[index02].seatData[index03].strSeatStatus =
                  "0";
              }
              return false;
            });
            return false;
          });
          return false;
        });
        return arr;
      });
      if (selectedSeats.length === 10) {
        handleSeatSelect(index1, index2, index3);
      }
    }
  };
  const handleInitBooking = async () => {
    dispatch(PagesIndex.showLoader());
    handleTermsClose();
    const activeUtm = getStoredUtm();
    let utmQuery = "";
    if (activeUtm?.utm_source && activeUtm.utm_source !== "direct") {
      utmQuery += `&utm_source=${encodeURIComponent(activeUtm.utm_source)}`;
    }
    if (activeUtm?.utm_campaign) {
      utmQuery += `&utm_campaign=${encodeURIComponent(activeUtm.utm_campaign)}`;
    }
    await PagesIndex.apiGetHandler(
      PagesIndex.Api.INIT_SEAT_BOOKING,
      location.state.cId + "/" + movieId + "?" + new Date().getTime() + utmQuery
    ).then(async (res) => {
      if (res?.status === 200) {
        await addSeats(res.data.initTransId, res?.data?.bookingSessionId);
      } else if (res?.status == 409) {
        PagesIndex.toast.error(res?.message);
        dispatch(PagesIndex.hideLoader());
        navigate("/");
      } else if (res?.data?.data == "Invalid License Code !!!") {
        PagesIndex.toast.error(res?.data?.data);
        dispatch(PagesIndex.hideLoader());
      } else {
        PagesIndex.toast.error(res?.message || "Failed to initialize booking session");
        dispatch(PagesIndex.hideLoader());
      }
    }).catch((err) => {
      console.error("Init booking error:", err);
      PagesIndex.toast.error("Network error while starting booking. Please try again.");
      dispatch(PagesIndex.hideLoader());
    });
  };

  const addSeats = async (transactionId, bookingSessionId) => {
    const activeShowId =
      showId ||
      showTimingsData?.find((s) => s.sessionId === selectedSessionId)?._id ||
      location.state?.showId;

    const matchedPrice =
      areaPriceDetailsList?.find(
        (p) => String(p.areaCatCode) === String(seatDetails[0]?.areaCode)
      );

    const activeTTypeCode =
      selectedAreaData?.tTypeCode ||
      matchedPrice?.tTypeCode ||
      areaPriceDetailsList?.[0]?.tTypeCode ||
      "0001";

    const urlEncoded = new URLSearchParams();
    urlEncoded.append("showId", activeShowId);
    urlEncoded.append(
      "id",
      `${location.state.cId}|${transactionId}|${selectedSessionId}|${activeTTypeCode}|${selectedSeats.length}`
    );
    await PagesIndex.apiPostHandler(PagesIndex.Api.ADD_SEATS, urlEncoded)
      .then(async (res) => {
        if (res?.status === 200) {
          // take transactionId from add seat Response
          let newStrTransId = res.data.data.strTransId;
          const vistaTotal = Number(res.data?.data?.curTicketsTotal) || Number(res.data?.data?.curTotal) || 0;
          await setSeats(newStrTransId, bookingSessionId, vistaTotal);
        } else {
          const errMsg =
            (res?.message && res.message !== "Bad request" ? res.message : null) ||
            (typeof res?.data?.data === "string" ? res.data.data : null) ||
            (typeof res?.data?.msg === "string" && res.data.msg !== "fail" ? res.data.msg : null) ||
            (typeof res?.data === "string" ? res.data : null) ||
            (typeof res?.message === "string" ? res.message : null) ||
            "Seat reservation failed. Please retry.";
          PagesIndex.toast.error(errMsg);
          dispatch(PagesIndex.hideLoader());
        }
      })
      .catch((error) => {
        console.log(error, ":Error");
        PagesIndex.toast.error("Network error while reserving seats. Please try again.");
        dispatch(PagesIndex.hideLoader());
      });
  };

  console.log(seatDetails, ":seatDetails");

  const setSeats = async (transactionId, bookingSessionId, vistaTotal = 0) => {
    const activeShowId =
      showId ||
      showTimingsData?.find((s) => s.sessionId === selectedSessionId)?._id ||
      location.state?.showId;

    const seatString = `|${seatDetails?.length}${seatDetails
      ?.map((detail) => {
        return `|${detail.areaCode}|${detail.areaNumber}|${detail.SeatRowId}|${detail.seatNumber}`;
      })
      .join("")}|`;
    const urlEncoded = new URLSearchParams();
    urlEncoded.append("cinemaId", location.state.cId);
    urlEncoded.append("cinemaObjId", location.state.c_Id);
    urlEncoded.append("movieObjId", movieData?._id);
    urlEncoded.append("showObjId", activeShowId);
    urlEncoded.append("strTransId", transactionId);
    urlEncoded.append("lngSessionId", selectedSessionId);
    urlEncoded.append("strSelectedSeats", seatString);
    urlEncoded.append("city", region?.region || regionId || "");
    await PagesIndex.apiPostHandler(PagesIndex.Api.SET_SEATS, urlEncoded)
      .then(async (res) => {
        if (res?.status === 200) handleTermsClose();
        dispatch(PagesIndex.hideLoader());
        if (res?.status === 200) {
          const finalTicketTotal = vistaTotal > 0 ? vistaTotal : selectedPrice;
          dispatch(
            PagesIndex.getCinemaData({
              mId: movieId,
              rId: regionId,
              selectedSessionId: selectedSessionId,
              cinemaData: cinemaData,
              selectedAreaData: selectedAreaData,
              selectedSeats: selectedSeats.sort(),
              movieData: movieData,
              pGroupCode: pGroupCode,
              selectedShowTiming: selectedShowTiming,
              showDate: location.state?.showDate,
              convenienceFees: convenienceFees,
              isCoupleSeats: isCoupleSeats,
              ticketPriceDetails: {
                total: finalTicketTotal,
                tax1: tax1,
                tax2: tax2,
                tax3: tax3,
                tax4: tax4,
              },
              transactionId: transactionId,
              ticketType: seatDetails[0]?.strAreaDesc,
            })
          );

          navigate(
            {
              pathname: "/add-snacks",
              search: PagesIndex?.createSearchParams(
                appendUtmToParams({
                  mId: movieId,
                  rId: regionId,
                  sId: bookingSessionId,
                })
              ).toString(),
            },
            {
              state: {
                selectedSessionId: selectedSessionId,
                cinemaData: cinemaData,
                selectedAreaData: selectedAreaData,
                selectedSeats: selectedSeats.sort(),
                movieData: movieData,
                pGroupCode: pGroupCode,
                selectedShowTiming: selectedShowTiming,
                showDate: location.state?.showDate,
                convenienceFees: convenienceFees,
                isCoupleSeats: isCoupleSeats,
                ticketPriceDetails: {
                  total: finalTicketTotal,
                  tax1: tax1,
                  tax2: tax2,
                  tax3: tax3,
                  tax4: tax4,
                },
                transactionId: transactionId,
                ticketType: seatDetails[0]?.strAreaDesc,
              },
            }
          );

          localStorage.removeItem("discountData");
          window.history.replaceState({}, document.title);
        } else if (res?.data?.data == "Invalid License Code !!!") {
          PagesIndex.toast.error(res?.data?.data);
        } else {
          const errMsg =
            (res?.message && res.message !== "Bad request" ? res.message : null) ||
            (typeof res?.data?.data === "string" ? res.data.data : null) ||
            (typeof res?.data?.msg === "string" && res.data.msg !== "fail" ? res.data.msg : null) ||
            (typeof res?.data === "string" ? res.data : null) ||
            (typeof res?.message === "string" ? res.message : null) ||
            "Could not lock selected seats. Please select different seats.";
          PagesIndex.toast.error(errMsg);
        }
      })
      .catch((err) => {
        console.error("setSeats error:", err);
        PagesIndex.toast.error("Network error while locking seats. Please try again.");
        dispatch(PagesIndex.hideLoader());
      });
  };
  const renderSeatRow = (item, key1) => (
    <>
      <Index.TableRow>
        <Index.TableCell component="th" scope="row" colSpan={15}>
          {item.strAreaDesc?.includes("COUPLE")
            ? `${item.strAreaDesc} (Each) - ₹${item?.area_price}`
            : `${item.strAreaDesc} - ₹${item?.area_price}`}
        </Index.TableCell>
      </Index.TableRow>
      {item.rowData.map((res, key2) => renderSeat(res, key1, key2))}
    </>
  );

  const renderSeat = (res, key1, key2) => (
    <Index.TableRow key={key2}>
      <Index.TableCell align="center">{res.strRowPhyID}</Index.TableCell>
      {res.seatData.map((resItem, key3) =>
        renderSeatCell(resItem, key1, key2, key3, res.strRowPhyID)
      )}
    </Index.TableRow>
  );

  const renderSeatCell = (resItem, key1, key2, key3, rowName) => {
    const handleSeatClick = async () => {
      resItem?.Key != null && (await handleSeatSelection(key1, key2, key3));
    };

    return (
      <Index.TableCell align="center" key={key3}>
        {resItem.Key && (
          <Index.Box className="seat-box" onClick={handleSeatClick}>
            <PagesIndex.SeatIcon
              open={resItem.strSeatStatus === "0"}
              selected={resItem.strSeatStatus === "-1"}
              reserved={resItem.strSeatStatus === "1"}
              strSeatNumber={resItem.strSeatNumber}
              rowName={rowName}
            />
            <Index.Box className="seat-box-tooltip">
              <img src={PagesIndex.Png.NoImage} alt="Ticket Cancellation" />
            </Index.Box>
          </Index.Box>
        )}
      </Index.TableCell>
    );
  };

  const renderTableBody = () => (
    <Index.TableBody>
      {/* {seatLayout?.map((item, key1) => renderSeatRow(item, key1))} */}
      {seatLayout?.map((item, key1) => renderSeatRow(item, key1))}
    </Index.TableBody>
  );

  const renderTable = () =>
    seatLayout.length ? (
      <Index.Box className="table-scroll-content cus-scrollbar">
        {" "}
        <Index.Table>{renderTableBody()}</Index.Table>
      </Index.Box>
    ) : (
      <Index.Box className="no-found-svg-box">
        <Index.EventSeatIcon />
        {seatLayoutError ? (
          <>
            <span>{seatLayoutError}</span>
            <PagesIndex.Button
              primary
              onClick={() => {
                setIsLoading(true);
                if (!pGroupCode || !movieData?.name) {
                  getShowTimingsByCinemaAndMovie();
                } else {
                  getSeatLayout(pGroupCode, selectedSessionId);
                }
              }}
              style={{ marginTop: "12px" }}
            >
              Retry
            </PagesIndex.Button>
          </>
        ) : (
          "No Seats Available"
        )}
      </Index.Box>
    );
  return (
    <Index.Box className="main-seat-management">
      <Index.Box className="cus-container">
        <Index.Box className="seat-management-header">
          <Index.Typography
            variant="h1"
            component="h1"
            className="header-title"
          >
            {movieData?.name}
          </Index.Typography>
          <Index.Typography
            variant="p"
            component="p"
            className="header-content"
          >
            {PagesIndex.moment(location.state?.showDate, "YYYY-MM-DD").format(
              "dddd, DD MMM"
            )}{" "}
            ({movieData?.languages}{" "}
            {movieData?.movieType?.includes("3D") ? "3D" : "2D"} )
          </Index.Typography>
          <Index.Box className="header-timing-box cus-scrollbar">
            <Index.Box className="header-timing-box-inner">
              {showTimingsData.map((item, key) => {
                const attributes = item?.sessionAdditionalData
                  ?.split("|")
                  .filter((data) => data?.includes("SCREENATTRIBUTES"))
                  ?.join("")
                  ?.split("SCREENATTRIBUTES=")
                  .filter((data) => data)
                  ?.join(", ");
                return (
                  <PagesIndex.Button
                    key={item?._id}
                    className={`movie-timing ${
                      PagesIndex.formatShowDateTime(
                        item.sessionRealShow,
                        "hh:mm A"
                      ) === selectedShowTiming
                        ? "selected"
                        : ""
                    }`}
                    onClick={() => {
                      setSelectedShowTiming(
                        PagesIndex.formatShowDateTime(
                          item.sessionRealShow,
                          "hh:mm A"
                        )
                      );
                      setSelectedSessionId(item?.sessionId);
                      setPGroupCode(item?.pGroupCode);
                      setShowId(item?._id);
                    }}
                  >
                    {PagesIndex.formatShowDateTime(
                      item.sessionRealShow,
                      "hh:mm A"
                    )}
                    <Index.Typography
                      variant="span"
                      component="span"
                      className="movie-timing-label"
                    >
                      {attributes}
                    </Index.Typography>

                    {item?.areas?.filter((a) => Number(a?.price) > 0).length > 0 && (
                      <Index.Box className="movie-timing-tooltip">
                        {item.areas
                          .filter((a) => Number(a?.price) > 0)
                          .map((areaItem, areaKey) => (
                            <Index.Box
                              key={areaItem.code || areaKey}
                              className="timing-tooltip-item"
                            >
                              <Index.Typography
                                variant="p"
                                component="p"
                                className="timing-tooltip-price"
                              >
                                ₹{areaItem.price}
                              </Index.Typography>
                              <Index.Typography
                                variant="p"
                                component="p"
                                className="timing-tooltip-class"
                              >
                                {areaItem.label}
                              </Index.Typography>
                              <Index.Typography
                                variant="p"
                                component="p"
                                className={`timing-tooltip-availability ${
                                  areaItem.statusColour === "Y"
                                    ? "filling-fast"
                                    : areaItem.statusColour === "R"
                                    ? "sold-out"
                                    : "available"
                                }`}
                              >
                                {areaItem.statusColour === "Y"
                                  ? "Filling Fast"
                                  : areaItem.statusColour === "R"
                                  ? (areaItem.aSeats ? "Almost Full" : "Sold Out")
                                  : "Available"}
                              </Index.Typography>
                            </Index.Box>
                          ))}
                      </Index.Box>
                    )}
                  </PagesIndex.Button>
                );
              })}
            </Index.Box>
          </Index.Box>
        </Index.Box>
        <Index.Box className="seat-management-body">
          <Index.Box className="seat-box-wrapper">
            <Index.Box className="seat-box-inner ">
              <Index.Box className="seat-box-inner-wrapper">
                <Index.Box className="screen-box">
                  <img
                    src={PagesIndex.Svg.ScreenImg}
                    width=""
                    height=""
                    alt="screen"
                  />
                  <Index.Typography
                    component="span"
                    variant="span"
                    className="screen-box-text"
                  >
                    SCREEN THIS WAY
                  </Index.Typography>
                </Index.Box>
                {!isLoading ? (
                  renderTable()
                ) : (
                  <Index.Box className="no-found-svg-box">
                    <Index.EventSeatIcon />
                    Loading...
                  </Index.Box>
                )}
              </Index.Box>
            </Index.Box>
            <Index.Box className="seat-suggestion-box">
              <Index.Box className="seat-available">
                <Index.Typography
                  variant="span"
                  component="span"
                  className="seat-suggestion-color"
                ></Index.Typography>
                <Index.Typography
                  variant="span"
                  component="span"
                  className="seat-suggestion-text"
                >
                  Available
                </Index.Typography>
              </Index.Box>
              <Index.Box className="seat-reserved">
                <Index.Typography
                  variant="span"
                  component="span"
                  className="seat-suggestion-color"
                ></Index.Typography>
                <Index.Typography
                  variant="span"
                  component="span"
                  className="seat-suggestion-text"
                >
                  Reserved
                </Index.Typography>
              </Index.Box>
              <Index.Box className="seat-selected">
                <Index.Typography
                  variant="span"
                  component="span"
                  className="seat-suggestion-color"
                ></Index.Typography>
                <Index.Typography
                  variant="span"
                  component="span"
                  className="seat-suggestion-text"
                >
                  Selected
                </Index.Typography>
              </Index.Box>
            </Index.Box>
          </Index.Box>
          <Index.Box className="summary-box-wrapper">
            <Index.Typography
              variant="p"
              component="p"
              className="summary-main-title"
            >
              Your Booking
            </Index.Typography>
            <Index.Box className="summary-box-inner cus-scrollbar">
              <Index.Box className="booking-summary">
                <Index.Box className="selected-movie summary-box-row">
                  <img
                    src={
                      movieData?.poster
                        ? `${PagesIndex.IMAGES_API_ENDPOINT}/${movieData?.poster}`
                        : PagesIndex.Png.NoImage
                    }
                    width="1280"
                    height="80"
                    alt="movie detail"
                    onError={({ currentTarget }) => {
                      currentTarget.onerror = null; // prevents looping
                      currentTarget.src = PagesIndex.Png.NoImage;
                    }}
                  />
                  <Index.Typography>
                    <Index.Typography className="summary-title">
                      {movieData?.name}
                    </Index.Typography>
                    <Index.Typography className="summary-subtitle">
                      ({" "}
                      {movieData?.category &&
                        `${movieData?.category?.replace(", ", " | ")} |`}
                      {movieData?.censorRating && movieData?.censorRating} )
                    </Index.Typography>
                  </Index.Typography>
                </Index.Box>
                <Index.Box className="selected-seat summary-box-row">
                  <PagesIndex.SeatIcon selected />
                  <Index.Typography
                    variant="span"
                    component="span"
                    className="summary-title"
                  >
                    {`${selectedSeats?.length} ${
                      selectedSeats?.length <= 1 ? "Seat" : "Seats"
                    } `}
                    {/* {selectedSeats?.length
                      ? `(${[...new Set(selectedSeats)]
                        ?.toString()
                        ?.replaceAll(",", ", ")})`
                      : ""} */}

                    {selectedSeats?.length
                      ? `(${selectedSeats?.sort()?.join(",")})`
                      : ""}
                  </Index.Typography>
                </Index.Box>
                <Index.Box className="selected-cinema summary-box-row">
                  <Index.FmdGoodIcon />
                  <Index.Box>
                    <Index.Typography
                      variant="span"
                      component="span"
                      className="summary-title"
                    >
                      {cinemaData?.displayName}
                    </Index.Typography>
                    <Index.Typography
                      variant="span"
                      component="span"
                      className="summary-subtitle"
                    >
                      {cinemaData?.address}
                    </Index.Typography>
                  </Index.Box>
                </Index.Box>
                <Index.Box className="selected-time summary-box-row">
                  <Index.WatchLaterIcon />
                  <Index.Typography
                    variant="span"
                    component="span"
                    className="summary-title"
                  >
                    {PagesIndex.moment(location?.state?.showDate, "YYYY-MM-DD").format(
                      "DD/MM/YYYY"
                    ) +
                      " " +
                      selectedShowTiming}
                  </Index.Typography>
                </Index.Box>
              </Index.Box>
              {selectedSeats?.length > 0 && (
                <Index.Box className="payment-summary">
                  <Index.Box className="payment-summary-row">
                    <Index.Typography
                      variant="p"
                      component="p"
                      className="payment-summary-label"
                    >
                      <Index.Typography variant="p" component="p">
                        Tickets
                      </Index.Typography>
                      <Index.Typography variant="p" component="p">
                        {`${selectedSeats?.length} x ${seatDetails[0]?.strAreaDesc}`}
                      </Index.Typography>
                    </Index.Typography>

                    <Index.Typography
                      variant="p"
                      component="p"
                      className="payment-summary-price"
                    >
                      {parseFloat(selectedPrice).toFixed(2) !== "NaN"
                        ? `₹${parseFloat(selectedPrice).toFixed(2)}`
                        : 0}
                    </Index.Typography>
                  </Index.Box>

                  {/* Payment Details Section */}
                  <Index.Box className="payment-details-seat">
                    <Index.Box className="payment-summary-row">
                      <Index.Typography>Payment Details</Index.Typography>
                    </Index.Box>
                  </Index.Box>
                  <Index.Box className="payment-summary-row sub-total-space-summery">
                    <Index.Typography
                      variant="p"
                      component="p"
                      className="payment-summary-label"
                    >
                      <Index.Typography variant="p" component="p">
                        Sub Total
                      </Index.Typography>
                    </Index.Typography>

                    <Index.Typography
                      variant="p"
                      component="p"
                      className="payment-summary-price"
                    >
                      {parseFloat(selectedPrice).toFixed(2) !== "NaN"
                        ? `₹${parseFloat(selectedPrice).toFixed(2)}`
                        : 0}
                    </Index.Typography>
                  </Index.Box>

                  <Index.Box className="payment-summary-row-tax">
                    <Index.Box className="selected-snacks-box">
                      {/* Taxes & Fees Accordion */}
                      <Index.Accordion className="accordion-select-payment">
                        <Index.AccordionSummary
                          // expandIcon={<Index.ExpandMoreIcon />}
                          aria-controls="panel1a-content"
                          id="panel1a-header"
                          className="accordion-select-summery"
                        >
                          <Index.Box className="accro-down-content">
                            <Index.Typography className="acrro-title-tax-details">
                              Taxes & Fees
                            </Index.Typography>
                            <Index.Box className="down-up-acrro-icon">
                              <Index.ExpandMoreIcon />
                            </Index.Box>
                          </Index.Box>
                          {/* <Index.Typography style={{ marginLeft: 'auto' }}>₹{parseFloat(convenienceFees + (convenienceFees * 0.18)).toFixed(2)}</Index.Typography> */}
                        </Index.AccordionSummary>
                        <Index.AccordionDetails className="acrro-details-tax">
                          <Index.Grid
                            container
                            justifyContent="space-between"
                            className="space-accro-bottom"
                          >
                            <Index.Typography
                              variant="body2"
                              className="acrro-title-tax-details"
                            >
                              Convenience Fee <br /> (SAC CODE: 995212)
                            </Index.Typography>
                            <Index.Typography
                              variant="body2"
                              className="acrro-title-taxamount"
                            >
                              ₹{parseFloat(convenienceFees).toFixed(2)}
                            </Index.Typography>
                          </Index.Grid>
                          <Index.Grid
                            container
                            justifyContent="space-between"
                            className="space-accro-bottom"
                          >
                            <Index.Typography
                              variant="body2"
                              className="acrro-title-tax-details"
                            >
                              GST
                            </Index.Typography>
                            <Index.Typography
                              variant="body2"
                              className="acrro-title-taxamount"
                            >
                              ₹{parseFloat(convenienceFees * 0.18).toFixed(2)}
                            </Index.Typography>
                          </Index.Grid>
                          <Index.Grid
                            container
                            justifyContent="space-between"
                            className="space-accro-bottom"
                          >
                            <Index.Typography
                              variant="body2"
                              className="acrro-title-tax-details"
                            >
                              GST Number:
                            </Index.Typography>
                            <Index.Typography
                              variant="body2"
                              className="acrro-title-taxamount"
                            >
                              {cinemaData?.GSTNumber}
                            </Index.Typography>
                          </Index.Grid>
                        </Index.AccordionDetails>
                      </Index.Accordion>
                    </Index.Box>
                  </Index.Box>
                </Index.Box>
              )}
            </Index.Box>
            <Index.Box className="total-payment-row">
              <Index.Typography
                variant="p"
                component="p"
                className="total-payment"
              >
                Total :
              </Index.Typography>
              <Index.Typography
                variant="p"
                component="p"
                className="total-payment"
              >
                {parseFloat(
                  selectedPrice + convenienceFees + convenienceFees * 0.18
                ).toFixed(2) !== "NaN"
                  ? `₹${parseFloat(
                      selectedPrice + convenienceFees + convenienceFees * 0.18
                    ).toFixed(2)}`
                  : 0}
              </Index.Typography>
            </Index.Box>
            <Index.Box className="summary-box-button">
              <PagesIndex.Button
                primary
                className="book-now-btn"
                onClick={handleTermsOpen}
                disabled={!selectedSeats.length}
              >
                Book Now
              </PagesIndex.Button>
              {/* <Index.Link
                to="/add-snacks"
                className="add-snacks-btn btn btn-secondary"
              >
                Add Snacks
              </Index.Link> */}
            </Index.Box>
          </Index.Box>
        </Index.Box>
      </Index.Box>
      <Index.Modal
        open={openWarning}
        onClose={handleCloseWarning}
        className="max-seat-warning-modal common-modal"
      >
        <Index.Box className="max-seat-warning-modal-inner common-modal-inner">
          <Index.Box className="modal-inner cus-scrollbar">
            <Index.Box className="max-seat-warning">
              <Index.ErrorIcon />
              Warning
            </Index.Box>
            <Index.Typography className="max-seat-warning-text">
              You cannot select more than 10 seats.
            </Index.Typography>
          </Index.Box>
        </Index.Box>
      </Index.Modal>
      <Index.Modal
        open={openTerms}
        onClose={handleTermsClose}
        aria-labelledby="terms-modal-title"
        aria-describedby="terms-modal-description"
        className="terms-modal common-modal"
      >
        <Index.Box className="terms-modal-inner common-modal-inner">
          <Index.Box className="terms-modal-title common-modal-title">
            Terms & Conditions
          </Index.Box>
          <Index.Box className="modal-inner cus-scrollbar">
            <Index.Box className="terms-modal-content">
              <Index.Typography variant="p" component="p">
                1. Tickets purchased for a connplex are valid for that
                particular connplex only.
              </Index.Typography>
              <Index.Typography variant="p" component="p">
                2. Patrons below the age of 18 years are not allowed for movies
                certified “A”.
              </Index.Typography>
              <Index.Typography variant="p" component="p">
                3. Patrons must carry proof of age for watching movies certified
                “A”.
              </Index.Typography>
              <Index.Typography variant="p" component="p">
                4. Purchase of ticket is required for children above the age of
                3 years.
              </Index.Typography>
              <Index.Typography variant="p" component="p">
                5. Tickets once sold are non-transferable and non-refundable.
              </Index.Typography>
              <Index.Typography variant="p" component="p">
                6. Outside Food & Beverage is not allowed inside the cinema.
              </Index.Typography>
              <Index.Typography variant="p" component="p">
                7. Patrons under the influence of alcohol or drugs will be
                denied entry by the cinema staff.
              </Index.Typography>
              <Index.Typography
                variant="p"
                component="p"
                className="note-title"
              >
                Note:
              </Index.Typography>
              <Index.Typography variant="p" component="p">
                CONNPLEX, it's employees, and/ or management does not take
                responsibility for loss or damage to articles or personal
                belongings that patrons may carry inside the cinema premises.
              </Index.Typography>
              <Index.Typography variant="p" component="p">
                The following items are strictly prohibited inside the cinema:
                Handbags, carry bags, helmets, eatables (including
                bidi-cigarette, gutka, tambaku/ tobacco, paan masala, chewing
                gum, chocolates, chips, etc.), liquor, drinks, camera, laptop,
                knife, lighter, matchbox, cigarette, firearms & all kind of
                inflammable objects.
              </Index.Typography>
              <Index.Typography variant="p" component="p">
                Please follow all COVID-related guidelines.
              </Index.Typography>
              <Index.Typography variant="p" component="p">
                Movie Schedules and rates are subject to change without prior
                notice.
              </Index.Typography>
            </Index.Box>
          </Index.Box>
          <Index.Box className="terms-modal-btn">
            <PagesIndex.Button
              primary
              onClick={() => {
                if (isLoggedIn) {
                  handleInitBooking();
                } else {
                  signInOpen();
                }
              }}
            >
              Accept
            </PagesIndex.Button>
            <PagesIndex.Button
              className="btn-secondary"
              onClick={() => {
                handleTermsClose();
              }}
            >
              Cancel
            </PagesIndex.Button>
          </Index.Box>
        </Index.Box>
      </Index.Modal>
      <Index.Modal
        open={toggle}
        onClose={signInClose}
        aria-labelledby="signin-modal-title"
        aria-describedby="signin-modal-description"
        className="signin-modal"
      >
        <PagesIndex.Login signInClose={signInClose} />
      </Index.Modal>
    </Index.Box>
  );
}

export default SeatManagement;
