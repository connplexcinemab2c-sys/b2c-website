import React, { Suspense, lazy } from "react";
import { Route, Routes } from "react-router-dom";
import Layout from "../components/user/defaultLayout/Layout";

const Home = lazy(() => import("../container/pages/user/home/Home"));
const About = lazy(() => import("../container/pages/user/about/About"));
const Contact = lazy(() => import("../container/pages/user/contact/Contact"));
const MovieDetail = lazy(() => import("../container/pages/user/movieDetail/MovieDetail"));
const SeatManagement = lazy(() => import("../container/pages/user/seatManagement/SeatManagement"));
const AddSnacks = lazy(() => import("../container/pages/user/addSnacks/AddSnacks"));
const Gallery = lazy(() => import("../container/pages/user/gallery/Gallery"));
const Account = lazy(() => import("../container/pages/user/account/Account"));
const Cinema = lazy(() => import("../container/pages/user/cinema/Cinema"));
const Calender = lazy(() => import("../container/pages/user/calender/Calender"));
const Ecommerce = lazy(() => import("../container/pages/user/ecommerce/Ecommerce"));
const PrivacyPolicy = lazy(() => import("../container/pages/user/privacyPolicy/PrivacyPolicy"));
const TermsConition = lazy(() => import("../container/pages/user/termsCondition/TermsCondition"));
const Membership = lazy(() => import("../container/pages/user/membership/Membership"));
const TransactionFailed = lazy(() => import("../container/pages/user/transactionFailed/TransactionFailed"));
const GallaryImages = lazy(() => import("../container/pages/user/gallery/gallaryImages/GallaryImages"));
const PageNotFound = lazy(() => import("../container/pages/user/pageNotFound/PageNotFound"));
const ConfirmationScreen = lazy(() => import("../container/pages/user/confirmationScreen/ConfirmationScreen"));
const BookingInfo = lazy(() => import("../container/pages/user/bookingInfo/BookingInfo"));
const Faq = lazy(() => import("../container/pages/user/faq/Faq"));
const Franchise = lazy(() => import("../container/pages/user/franchise/Franchise"));
const CinemaInner = lazy(() => import("../container/pages/user/cinema/cinemaInner/CinemaInner"));
const BookingHistory = lazy(() => import("../container/pages/user/bookingHistory/BookingHistory"));
const LegalNotice = lazy(() => import("../container/pages/user/legalNotice/LegalNotice"));
const Advertise = lazy(() => import("../container/pages/user/advertise/Advertise"));
const Career = lazy(() => import("../container/pages/user/career/Career"));
const MyTicket = lazy(() => import("../container/pages/user/myTicket/MyTicket"));
const DownloadTicket = lazy(() => import("../container/pages/user/myTicket/DownloadTicket"));
const Blog = lazy(() => import("../container/pages/user/blog/Blog"));
const BlogDetails = lazy(() => import("../container/pages/user/blog/BlogDetails"));
const RefundPolicy = lazy(() => import("../container/pages/user/refundPolicy/RefundPolicy"));
const MembershipConfirmationScreen = lazy(() => import("../container/pages/user/membership/MembershipConfirmationScreen"));
const MembershipFailed = lazy(() => import("../container/pages/user/membership/MembershipFailed"));
const MembershipTermsAndCondition = lazy(() => import("../container/pages/user/membership/MembershipTermsAndCondition"));

// start investors pages (lazy-loaded so booking funnel stays fast)
const InvestorSection = lazy(() => import("../container/pages/user/investorSection/InvestorSection"));
const InvestorLayout = lazy(() => import("../container/pages/user/investorSection/InvestorLayout"));
const BoardMeeting = lazy(() => import("../container/pages/user/investorSection/Announcements/BoardMeeting"));
const AnnualReport = lazy(() => import("../container/pages/user/investorSection/AnnualReport"));
const AnnualReturns = lazy(() => import("../container/pages/user/investorSection/AnnualReturns"));
const BoardOfDirectors = lazy(() => import("../container/pages/user/investorSection/BoardOfDirectors"));
const POSH = lazy(() => import("../container/pages/user/investorSection/Committees/POSH"));
const VariousCommiteeForBoard = lazy(() => import("../container/pages/user/investorSection/Committees/VariousCommiteeForBoard"));
const FinancialResults = lazy(() => import("../container/pages/user/investorSection/FinancialResults"));
const Greviances = lazy(() => import("../container/pages/user/investorSection/Committees/Greviances"));
const GeneralMeeting = lazy(() => import("../container/pages/user/investorSection/Announcements/GeneralMeeting"));
const Compliances = lazy(() => import("../container/pages/user/investorSection/Announcements/Compliances"));
const OtherAnnouncements = lazy(() => import("../container/pages/user/investorSection/Announcements/OtherAnnouncements"));
const ShareholdingPatterns = lazy(() => import("../container/pages/user/investorSection/ShareholdingPatterns"));
const InvestorGrievances = lazy(() => import("../container/pages/user/investorSection/InvestorGrievances"));
const Disclosure = lazy(() => import("../container/pages/user/investorSection/Disclosure"));
const Meetings = lazy(() => import("../container/pages/user/investorSection/Meetings"));
const PRMedia = lazy(() => import("../container/pages/user/investorSection/PRMedia"));
const InitialPublicOffer = lazy(() => import("../container/pages/user/investorSection/InitialPublicOffer"));
const Policies = lazy(() => import("../container/pages/user/investorSection/Policies"));
const Committees = lazy(() => import("../container/pages/user/investorSection/Committees/Committees"));
const DraftRedHerringProspectus = lazy(() => import("../container/pages/user/investorSection/InitialPublicOffer/DraftRedHerringProspectus"));
const VigilMechanismPolicy = lazy(() => import("../container/pages/user/investorSection/Policies/VigilMechanismPolicy"));
const PolicyOnRelatedPartyTransaction = lazy(() => import("../container/pages/user/investorSection/Policies/PolicyOnRelatedPartyTransaction"));
const PolicyForDeterminationOfMateriality = lazy(() => import("../container/pages/user/investorSection/Policies/PolicyForDeterminationOfMateriality"));
const PoliciesOnPaymentsToNonExecutiveDirectors = lazy(() => import("../container/pages/user/investorSection/Policies/PoliciesOnPaymentsToNonExecutiveDirectors"));
const NRCPolicy = lazy(() => import("../container/pages/user/investorSection/Policies/NRCPolicy"));
const FamilarisationProgramme = lazy(() => import("../container/pages/user/investorSection/Policies/FamilarisationProgramme"));
const DividendDistributionPolicy = lazy(() => import("../container/pages/user/investorSection/Policies/DividendDistributionPolicy"));
const CSRPolicy = lazy(() => import("../container/pages/user/investorSection/Policies/CSRPolicy"));
const CodeOfPracticesAndProcedures = lazy(() => import("../container/pages/user/investorSection/Policies/CodeOfPracticesAndProcedures"));
const COCForDirKMP = lazy(() => import("../container/pages/user/investorSection/Policies/COCForDirKMP"));
const AbridgedProspectus = lazy(() => import("../container/pages/user/investorSection/InitialPublicOffer/AbridgedProspectus"));
const BasisOfAllotmentAdvertisement = lazy(() => import("../container/pages/user/investorSection/InitialPublicOffer/BasisOfAllotmentAdvertisement"));
const GID = lazy(() => import("../container/pages/user/investorSection/InitialPublicOffer/GID"));
const IPOApplicationForm = lazy(() => import("../container/pages/user/investorSection/InitialPublicOffer/IPOApplicationForm"));
const MaterialContractsToTheIssue = lazy(() => import("../container/pages/user/investorSection/InitialPublicOffer/MaterialContractsToTheIssue"));
const MaterialDocuments = lazy(() => import("../container/pages/user/investorSection/InitialPublicOffer/MaterialDocuments"));
const PreIssueAdvertisement = lazy(() => import("../container/pages/user/investorSection/InitialPublicOffer/PreIssueAdvertisement"));
const Prospectus = lazy(() => import("../container/pages/user/investorSection/InitialPublicOffer/Prospectus"));
const RedHerringProspectus = lazy(() => import("../container/pages/user/investorSection/InitialPublicOffer/RedHerringProspectus"));
const POSHPolicy = lazy(() => import("../container/pages/user/investorSection/Policies/POSHPolicy"));
const DynamicPDFPage = lazy(() => import("../container/pages/user/investorSection/Policies/DynamicPDFPage"));

const RouteFallback = () => (
  <div style={{ minHeight: "60vh", display: "flex", alignItems: "center", justifyContent: "center" }}>
    <style>{"@keyframes routeSpin{to{transform:rotate(360deg)}}"}</style>
    <div style={{ width: 32, height: 32, border: "3px solid rgba(211,177,95,0.25)", borderTopColor: "#d3b15f", borderRadius: "50%", animation: "routeSpin 0.8s linear infinite" }} />
  </div>
);

function Routers() {
  return (
    <Suspense fallback={<RouteFallback />}>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/" element={<Home />} />
          <Route path="/about" element={<About />} />
          <Route path="/blog" element={<Blog />} />
          <Route path="/blog-details" element={<BlogDetails />} />
          <Route path="/contact" element={<Contact />} />
          <Route path="/movie-details" element={<MovieDetail />} />
          <Route path="/seat-management" element={<SeatManagement />} />
          <Route path="/add-snacks" element={<AddSnacks />} />
          <Route path="/gallery" element={<Gallery />} />
          <Route path="/gallery/:id" element={<GallaryImages />} />
          <Route path="/account" element={<Account />} />
          <Route path="/cinema" element={<Cinema />} />
          <Route path="/cinema-detail" element={<CinemaInner />} />
          <Route path="/calender" element={<Calender />} />
          <Route path="/ecommerce" element={<Ecommerce />} />
          <Route path="/privacy-policy" element={<PrivacyPolicy />} />
          <Route path="/refund-policy" element={<RefundPolicy />} />
          <Route path="/terms-conditions" element={<TermsConition />} />
          <Route path="/faq" element={<Faq />} />
          <Route path="/investors" element={<InvestorSection />} />
          <Route path="/franchise" element={<Franchise />} />
          <Route path="/membership" element={<Membership />} />
          <Route path="/membership-terms-condition" element={<MembershipTermsAndCondition />} />
          <Route path="/confirmation-screen" element={<ConfirmationScreen />} />
          <Route path="/my-booked-ticket" element={<ConfirmationScreen />} />
          <Route path="/booking-info/:transId" element={<BookingInfo />} />
          <Route path="/booking-history" element={<BookingHistory />} />
          <Route path="/legal-notice" element={<LegalNotice />} />
          <Route path="/advertise" element={<Advertise />} />
          <Route
            path="/membership-success"
            element={<MembershipConfirmationScreen />}
          />

          <Route path="/career" element={<Career />} />
        </Route>
        <Route path="/membership-failed" element={<MembershipFailed />} />
        <Route path="/transaction-failed" element={<TransactionFailed />} />
        {/* webView path */}
        <Route path="/app-booking-history" element={<BookingHistory />} />
        <Route path="/app-confirmation-screen" element={<ConfirmationScreen />} />
        <Route path="/app-transaction-failed" element={<TransactionFailed />} />
        <Route path="/app-privacy-policy" element={<PrivacyPolicy />} />
        <Route path="/app-refund-policy" element={<RefundPolicy />} />
        <Route path="/app-terms-conditions" element={<TermsConition />} />
        <Route path="/app-legal-notice" element={<LegalNotice />} />
        <Route path="/app-about" element={<About />} />
        <Route path="/app-faq" element={<Faq />} />
        {/* End */}
        <Route path="/my-ticket" element={<MyTicket />} />
        <Route path="/download-ticket" element={<DownloadTicket />} />
        <Route path="*" element={<PageNotFound />} />
        <Route path="/investors/" element={<InvestorLayout />}>
          <Route path=":pageSlug" element={<DynamicPDFPage />} />
          <Route path="board-meeting" element={<BoardMeeting />} />
          <Route path="compliances" element={<Compliances />} />
          <Route path="annual-report" element={<AnnualReport />} />
          <Route path="annual-returns" element={<AnnualReturns />} />
          <Route path="board-of-directors" element={<BoardOfDirectors />} />
          <Route path="posh-committee" element={<POSH />} />
          <Route path="other-announcements" element={<OtherAnnouncements />} />
          <Route path="financial-results" element={<FinancialResults />} />
          <Route path="general-meeting" element={<GeneralMeeting />} />
          <Route
            path="various-commitee-for-board"
            element={<VariousCommiteeForBoard />}
          />
          <Route path="initial-public-offer" element={<InitialPublicOffer />} />
          <Route path="policies" element={<Policies />} />
          <Route
            path="shareholding-patterns"
            element={<ShareholdingPatterns />}
          />
          <Route path="investor-grievances" element={<InvestorGrievances />} />
          <Route path="greviances" element={<Greviances />} />
          <Route path="meetings" element={<Meetings />} />
          <Route path="disclosure" element={<Disclosure />} />
          <Route path="pr-media" element={<PRMedia />} />
          <Route path="committees" element={<Committees />} />
          <Route
            path="draft-red-herring-prospectus"
            element={<DraftRedHerringProspectus />}
          />
          <Route
            path="vigil-mechanism-policy"
            element={<VigilMechanismPolicy />}
          />
          <Route
            path="policy-on-related-party-transaction"
            element={<PolicyOnRelatedPartyTransaction />}
          />
          <Route
            path="policy-for-determination-of-materiality"
            element={<PolicyForDeterminationOfMateriality />}
          />
          <Route
            path="policies-on-payments-to-non-executive-directors"
            element={<PoliciesOnPaymentsToNonExecutiveDirectors />}
          />
          <Route path="nrc-policy" element={<NRCPolicy />} />
          <Route
            path="familarisation-programme"
            element={<FamilarisationProgramme />}
          />
          <Route
            path="dividend-distribution-policy"
            element={<DividendDistributionPolicy />}
          />
          <Route path="csr-policy" element={<CSRPolicy />} />
          <Route
            path="code-of-practices-and-procedures"
            element={<CodeOfPracticesAndProcedures />}
          />
          <Route path="coc-for-dir-kmp" element={<COCForDirKMP />} />
          <Route path="abridged-prospectus" element={<AbridgedProspectus />} />
          <Route
            path="basis-of-allotment-advertisement"
            element={<BasisOfAllotmentAdvertisement />}
          />
          <Route path="gid" element={<GID />} />
          <Route path="ipo-application-form" element={<IPOApplicationForm />} />
          <Route
            path="material-contracts-to-the-issue"
            element={<MaterialContractsToTheIssue />}
          />
          <Route path="material-documents" element={<MaterialDocuments />} />
          <Route
            path="pre-issue-advertisement"
            element={<PreIssueAdvertisement />}
          />
          <Route path="prospectus" element={<Prospectus />} />
          <Route
            path="red-herring-prospectus"
            element={<RedHerringProspectus />}
          />
          <Route path="posh-policy" element={<POSHPolicy />} />
        </Route>
      </Routes>
    </Suspense>
  );
}

export default Routers;
