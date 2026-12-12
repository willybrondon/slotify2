/* eslint-disable eqeqeq */
import {
  Outlet,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import Navbar from "./Navbar";
import Sidebar from "./Sidebar";
import $ from "jquery";
import { useEffect } from "react";
import DashBoard from "../tables/Dashboard/DashBoard";
import Booking from "../tables/booking/Booking";
import { AdminProfile } from "./AdminProfile";
import { Expert } from "../tables/expert/Expert";
import Category from "../tables/category/Category";
import Service from "../tables/services/Service";
import { Review } from "../tables/review/Review";
import { User } from "../tables/User/User";
import Setting from "../tables/setting/Setting";
import ExpertProfile from "../tables/expert/ExpertProfile";
import { useDispatch, useSelector } from "react-redux";
import UpcomingBooking from "../tables/booking/UpcomingBooking";
import StaffEarning from "../tables/StaffEarning";
import SalonExpertPayments from "../tables/salon/SalonExpertPayments";
import ExpertRequest from "../tables/WithDrawal/ExpertRequest";
import Attendance from "../tables/Attendance";
import AttendanceTable from "../tables/AttendanceTable";
import UserProfile from "../tables/User/UserProfile";
import DailyBooking from "../tables/booking/DailyBooking";
import ExpertHistory from "../tables/expert/ExpertHistory";
import MonthlyReport from "../../component/tables/booking/MonthlyReport";
import Complain from "../tables/complain/Complain";
import AllPaymentHistory from "../tables/payment/AllPaymentHistory";
import ExpertPaymentHistory from "../tables/payment/ExpertWiseHistory";
import YearlyPayment from "../tables/payment/YearlyPayment";
import Holiday from "../tables/timeSlot/Holiday";
import { Salon } from "../tables/salon/Salon";
import SalonSchedule from "../tables/salon/SalonSchedule";
import ExpertBooking from "../tables/expert/ExpertBooking";
import SalonBooking from "../tables/salon/SalonBooking";
import UserBooking from "../tables/User/UserBooking";
import SalonProfile from "../tables/salon/SalonProfile";
import SalonHistory from "../tables/salon/SalonHistory";
import ParticularExpertEarnings from "../tables/expert/ParticularExpertEarnings";
import ParticularSalonSettlementInfo from "../tables/salon/ParticularSalonSettlementInfo";
import AddSalon from "../tables/salon/AddSalon";
import { ExpertDialogue } from "../tables/expert/ExpertDialogue";
import Appointment from "../tables/appointment/Appointment";
import { SalonRequest } from "../tables/salonRequest/SalonRequest";
import ProductCategory from "../tables/ProductCategory/ProductCategory";
import Attribute from "../tables/attributes/Attribute";
import Product from "../tables/ProductCategory/Product";
import ProductDetails from "../tables/ProductCategory/ProductDetails";
import PendingProduct from "../tables/ProductCategory/PendingProduct";
import ApprovedProduct from "../tables/ProductCategory/ApprovedProduct";
import RejectedProduct from "../tables/ProductCategory/RejectedProduct";
import Recharge from "../tables/Recharge";
import Order from "../tables/order/Order";
import OrderDetails from "../tables/order/OrderDetails";
import UserOrderHistory from "../tables/User/UserOrderHistory";
import SalonOrder from "../tables/salon/SalonOrder";
import Coupon from "../tables/coupon/Coupon";
import SubscriptionPlans from "../tables/subscription/SubscriptionPlans";
import AdminTeamCalendar from "../tables/calendar/AdminTeamCalendar";
import BlogAuthors from "../tables/blog/BlogAuthors";
import BlogPosts from "../tables/blog/BlogPosts";
import DemoRequests from "../tables/demoRequest/DemoRequests";

const Admin = () => {
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    if (
      location.pathname == "/" ||
      location.pathname == "/admin" ||
      location.pathname == "/admin/" ||
      location.pathname == ""
    ) {
      navigate("/admin/adminDashboard");
    }
  }, [location.pathname, navigate]);
  var webSize = $(window).width();

  return (
    <div className={`mainAdminGrid  ${webSize < 991 && "webAdminGrid"}`}>
      <Sidebar />

      <div className={`mainAdmin`}>
        <Navbar />
        <div className="adminStart">
          <Routes>
            <Route path="/adminDashboard" element={<DashBoard />} />
            <Route path="/teamCalendar" element={<AdminTeamCalendar />} />
            <Route path="/bookingTable" element={<Booking />} />
            <Route path="/adminProfile" element={<AdminProfile />} />
            <Route path="/allExperts" element={<Expert />} />
            <Route path="/expert/addExpert" element={<ExpertDialogue />} />
            <Route path="/expert/bookings" element={<ExpertBooking />} />
            <Route path="/categoryTable" element={<Category />} />
            <Route path="/orderTable" element={<Order />} />
            <Route path="/order/orderDetails" element={<OrderDetails />} />
            <Route path="/serviceTable" element={<Service />} />
            <Route path="/reviewTable" element={<Review />} />
            <Route path="/userTable" element={<User />} />
            <Route path="/user/bookings" element={<UserBooking />} />
            <Route path="/settingPage" element={<Setting />} />
            <Route
              path="/expert/getExpertProfile"
              element={<ExpertProfile />}
            />
            <Route
              path="/product/productTableDetails"
              element={<ProductDetails />}
            />
            <Route path="/staffEarning" element={<StaffEarning />} />
            <Route path="/recharge" element={<Recharge />} />
            <Route path="/salon/expertPayments" element={<SalonExpertPayments />} />
            <Route path="/expertWithdrawHistory" element={<ExpertRequest />} />
            <Route path="/holiday" element={<Holiday />} />
            <Route path="/futureBooking" element={<UpcomingBooking />} />
            <Route path="/attendance" element={<Attendance />} />
            <Route path="/attendanceTable" element={<AttendanceTable />} />
            <Route path="/user/userProfile" element={<UserProfile />} />
            <Route path="/user/orderHistory" element={<UserOrderHistory />} />
            <Route path="/dailyBookingTable" element={<DailyBooking />} />
            <Route path="/productCategoryTable" element={<ProductCategory />} />
            <Route path="/productTable" element={<Product />} />
            <Route path="/pendingProduct" element={<PendingProduct />} />
            <Route path="/approvedProduct" element={<ApprovedProduct />} />
            <Route path="/rejectedProduct" element={<RejectedProduct />} />
            <Route path="/productAttributes" element={<Attribute />} />
            <Route path="/expert/income" element={<ExpertHistory />} />
            <Route
              path="/particularExpert/income"
              element={<ParticularExpertEarnings />}
            />
            <Route path="/monthlyReport" element={<MonthlyReport />} />
            <Route path="/complainTable" element={<Complain />} />
            <Route path="/paymentHistory" element={<AllPaymentHistory />} />
            <Route path="/salonRequest" element={<SalonRequest />} />
            <Route
              path="/expert/paymentHistory"
              element={<ExpertPaymentHistory />}
            />
            <Route path="/yearlyPayment" element={<YearlyPayment />} />

            <Route path="/allSalon" element={<Salon />} />
            <Route path="/salon/addSalon" element={<AddSalon />} />
            <Route path="/salon/salonProfile" element={<SalonProfile />} />
            <Route path="/salon/bookings" element={<SalonBooking />} />
            <Route path="/salon/orders" element={<SalonOrder />} />
            <Route path="/salon/income" element={<SalonHistory />} />
            <Route path="/allSalon/schedule" element={<SalonSchedule />} />
            <Route
              path="/salon/particularSettlement"
              element={<ParticularSalonSettlementInfo />}
            />
            <Route path="/coupon" element={<Coupon />} />
            <Route path="/subscriptions" element={<SubscriptionPlans />} />
            <Route path="/demoRequests" element={<DemoRequests />} />
            <Route path="/blogAuthors" element={<BlogAuthors />} />
            <Route path="/blogPosts" element={<BlogPosts />} />
          </Routes>
        </div>
      </div>
    </div>
  );
};

export default Admin;
