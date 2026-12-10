import 'dart:convert';
import 'dart:developer';

import 'package:flutter/material.dart';
import 'package:flutter_stripe/flutter_stripe.dart';
import 'package:get/get.dart';
import 'package:in_app_purchase/in_app_purchase.dart';
import 'package:intl/intl.dart';
import 'package:salon_2/custom/bottom_sheet/payment_bottom_sheet.dart';
import 'package:salon_2/custom/dialog/confirm_dialog.dart';
import 'package:salon_2/custom/dialog/insufficient_wallet_dialog.dart';
import 'package:salon_2/custom/dialog/insufficient_wallet_recharge_dialog.dart';
import 'package:salon_2/custom/dialog/success_dialog.dart';
import 'package:salon_2/main.dart';
import 'package:salon_2/routes/app_routes.dart';
import 'package:salon_2/ui/booking_screen/model/create_booking_model.dart';
import 'package:salon_2/ui/booking_screen/model/get_booking_model.dart';
import 'package:salon_2/ui/booking_screen/model/get_check_booking_model.dart';
import 'package:salon_2/ui/booking_screen/model/get_expert_service_base_salon_model.dart';
import 'package:salon_2/ui/branch_detail_screen/model/get_salon_detail_model.dart';
import 'package:salon_2/ui/branch_detail_screen/controller/branch_detail_controller.dart';
import 'package:salon_2/ui/category_details/controller/category_detail_controller.dart';
import 'package:salon_2/ui/expert/expert_detail/controller/expert_detail_controller.dart';
import 'package:salon_2/ui/home_screen/controller/home_screen_controller.dart';
import 'package:salon_2/ui/payment_screen/method/flutter_wave/flutter_wave_service.dart';
import 'package:salon_2/ui/payment_screen/method/razor_pay/razor_pay_service.dart';
import 'package:salon_2/ui/payment_screen/method/stripe_payment/stripe_service.dart';
import 'package:salon_2/ui/search_screen/controller/search_screen_controller.dart';
import 'package:salon_2/ui/select_branch_screen/controller/select_branch_controller.dart';
import 'package:salon_2/ui/splash_screen/controller/splash_controller.dart';
import 'package:salon_2/ui/view_all_category/controller/view_all_category_controller.dart';
import 'package:salon_2/ui/wallet_screen/controller/wallet_screen_controller.dart';
import 'package:salon_2/ui/wallet_screen/model/get_coupon_model.dart';
import 'package:salon_2/utils/api_constant.dart';
import 'package:http/http.dart' as http;
import 'package:salon_2/utils/app_colors.dart';
import 'package:salon_2/utils/constant.dart';
import 'package:salon_2/services/app_exception/app_exception.dart';
import 'package:salon_2/utils/utils.dart';

class BookingScreenController extends GetxController {
  int currentStep = 0;
  int stepCount = 0;
  int selectExpert = -1;
  bool checkValue = false;
  bool isFirstTap = false;
  String selectedPayment = "cashAfterService";
  List<String> morningSlots = [];
  List<String> afternoonSlots = [];
  List<String> eveningSlots = [];
  List<String> selectedSlotsList = [];
  String selectedSlot = '';
  final Map<String, Set<String>> disabledSlotsMap = {};
  String? slotsString;
  String? expertId;
  double? rupee;
  String? formattedDate = DateFormat('yyyy-MM-dd').format(DateTime.now());
  String date = DateFormat('yyyy-MM-dd').format(DateTime.now());
  String formattedDateNow = "";
  List checkItem = [];
  String breakStartTimes = '';
  String breakEndTimes = '';
  List serviceId = [];
  double totalPrice = 0.0;
  double finalTaxRupee = 0.0;
  double withOutTaxRupee = 0.0;
  int? totalDuration;
  int? tax;
  int? totalMinute;
  String? salonId;
  String? expertDetail;
  String? salonName; // Add salon name variable
  String? salonAddress; // Add salon address variable
  List<dynamic> selectedExpertDataList = [];

  // Import the salon detail model and controller
  GetSalonDetailModel? getSalonDetailCategory;

  bool salonAcceptsStripe() {
    final globalStripe =
        splashController.settingCategory?.setting?.isStripePay == true;
    return globalStripe &&
        getSalonDetailCategory?.salon?.paymentOptions?.acceptStripe == true;
  }

  bool salonAcceptsCash() {
    final globalCash =
        splashController.settingCategory?.setting?.cashAfterService != false;
    if (!globalCash) return false;
    final opts = getSalonDetailCategory?.salon?.paymentOptions;
    if (opts == null) return true;
    return opts.acceptCash == true;
  }

  bool isWalletPayEnabled() {
    return splashController.settingCategory?.setting?.isWalletPay == true;
  }

  void setDefaultPaymentMethod() {
    if (isWalletPayEnabled()) {
      selectedPayment = "wallet";
    } else if (salonAcceptsCash()) {
      selectedPayment = "cashAfterService";
    } else if (salonAcceptsStripe()) {
      selectedPayment = "Stripe";
    } else if (splashController.settingCategory?.setting?.isMtnMomo == true) {
      selectedPayment = "MTN MoMo";
    } else {
      selectedPayment = "cashAfterService";
    }
    update([Constant.idStep3, Constant.idConfirm]);
  }

  void syncPaymentMethodsAfterSettingsRefresh() {
    final walletEnabled = isWalletPayEnabled();
    final stripeEnabled = salonAcceptsStripe();
    final mtnEnabled =
        splashController.settingCategory?.setting?.isMtnMomo == true;
    final cashEnabled = salonAcceptsCash();

    final current = selectedPayment;
    final currentStillValid = (current == "wallet" && walletEnabled) ||
        (current == "Stripe" && stripeEnabled) ||
        (current == "MTN MoMo" && mtnEnabled) ||
        (current == "cashAfterService" && cashEnabled);

    if (!currentStillValid) {
      setDefaultPaymentMethod();
    } else {
      update([Constant.idStep3, Constant.idConfirm]);
    }
  }

  num? rating;
  int? roundedRating;
  int? filledStars;

  /// Morning Slot Hide
  bool hasMorningSlots = true;

  /// AfterNoon Slot Hide
  bool hasAfternoonSlots = true;

  dynamic args = Get.arguments;
  HomeScreenController homeScreenController = Get.find<HomeScreenController>();
  SplashController splashController = Get.find<SplashController>();
  WalletScreenController walletScreenController =
      Get.find<WalletScreenController>();
  CategoryDetailController categoryDetailController =
      Get.put(CategoryDetailController());
  BranchDetailController branchDetailController =
      Get.put(BranchDetailController());
  SelectBranchController selectBranchController =
      Get.put(SelectBranchController());
  SearchScreenController searchScreenController =
      Get.put(SearchScreenController());

  TextEditingController searchEditingController = TextEditingController();
  TextEditingController couponCodeController = TextEditingController();

  //------ Split Break Time Variables ------//
  String? str;
  List? parts;
  String? breakStartTime;
  String? breakEndTime;

  //----------- API Variables -----------//
  GetBookingModel? getBookingModel;

  //----------- Coupon Variables -----------//
  GetCouponModel? getCouponModel;
  int applyCoupon = -1;
  String? selectedCouponId;
  String? manualCouponCode; // Store manually entered coupon code
  double couponDiscountAmount = 0.0;
  double totalPriceAfterDiscount = 0.0;
  GetCheckBookingModel? getCheckBookingCategory;
  CreateBookingModel? createBookingCategory;
  GetExpertServiceBaseSalonModel? getExpertServiceBaseSalonCategory;
  RxBool isLoading = false.obs;
  RxBool isLoading1 = false.obs;

  Map<String, PurchaseDetails>? purchases;

  String selectedVenue = "";

  void selectVenue(String venue) {
    selectedVenue = venue;
    update([Constant.idProgressView, Constant.idConfirm]);
  }

  void onAddressSelected() {
    // Update the UI to show the address is selected
    update([Constant.idProgressView, Constant.idConfirm]);
  }

  @override
  void onInit() async {
    log("Enter booking screen controller");

    // Reset loading state to prevent infinite loading on second booking
    isLoading1(false);
    isLoading(false);

    await splashController.refreshSettings();

    await getDataFromArgs();
    await onGetExpertServiceBasedSalonApiCall(
        serviceId: serviceId.join(","), salonId: salonId.toString());

    if (salonId != null && salonId.toString().isNotEmpty) {
      await fetchSalonDetails();
    }

    // Check if expert is pre-selected (coming from Top Experts)
    expertDetail = Constant.storage.read("expertDetail");
    if (expertDetail != null) {
      // For Top Experts: venue selection is step 0, staff info is step 1
      currentStep = 0;
      stepCount = 0;
      onExpertSelect();

      // Get salon name from home screen controller expert data
      await homeScreenController.onGetExpertApiCall(expertId: expertDetail!);
      if (homeScreenController.getExpertCategory?.data?.expert?.salonId?.name !=
          null) {
        salonName =
            homeScreenController.getExpertCategory!.data!.expert!.salonId!.name;
        log("Salon name from home controller: $salonName");
      }
    }

    // Salon address will be fetched from API when needed

    onCheckBoxClick();

    // Only call onGetSlotsList and splitBreakTime if getBookingModel exists
    // For regular salon bookings, these will be called after booking API is triggered
    if (getBookingModel != null) {
      onGetSlotsList();
      splitBreakTime();
    }

    update(
        [Constant.idServiceList, Constant.idBottomService, Constant.idConfirm]);

    Stripe.publishableKey =
        splashController.settingCategory?.setting?.stripePublishableKey ?? "";
    log("Stripe Publishable Key: ${splashController.settingCategory?.setting?.stripeSecretKey ?? ""}");
    log("Stripe Publishable Key:Stripe.publishableKey ${Stripe.publishableKey}");

    await Stripe.instance.applySettings();

    setDefaultPaymentMethod();

    // Ensure loading states are cleared when venue step is ready (fixes stuck loading on iOS/Android)
    isLoading1(false);
    isLoading(false);
    update([Constant.idProgressView, Constant.idSelectBranch]);

    super.onInit();
  }

  String getCurrentTime() {
    final now = DateTime.now();
    log("Time now == $now");
    final formatter = DateFormat('h:mm a');
    return formatter.format(now);
  }

  bool isTimePassed(String time) {
    final currentTime = getCurrentTime();
    log("..........timing == $time");
    return time.compareTo(currentTime) < 0;
  }

  getDataFromArgs() {
    if (args != null) {
      if (args[0] != null ||
          args[1] != null ||
          args[2] != null ||
          args[3] != null ||
          args[4] != null ||
          args[5] != null ||
          args[6] != null) {
        checkItem = args[0];
        totalPrice = args[1];
        finalTaxRupee = args[2];
        totalMinute = args[3];
        serviceId = args[4];
        withOutTaxRupee = args[5];
        salonId = args[6];

        log("booking controller checkItem :: $checkItem");
        log("booking controller serviceId :: $serviceId");
        log("booking controller totalPrice :: $totalPrice");
        log("booking controller finalTaxRupee :: $finalTaxRupee");
        log("booking controller totalMinute :: $totalMinute");
        log("booking controller withOutTaxRupee  :: $withOutTaxRupee");
        log("booking controller salonId :: $salonId");
      }
    }

    // Get salon name from expert data if coming from Top Experts
    expertDetail = Constant.storage.read("expertDetail");
    if (expertDetail != null) {
      // Try to get salon name from home screen controller
      try {
        salonName =
            homeScreenController.getExpertCategory?.data?.expert?.salonId?.name;
        log("Salon name from expert data: $salonName");
      } catch (e) {
        log("Error getting salon name: $e");
        salonName = "Salon"; // Default fallback
      }
    }
  }

  onCheckBoxClick() {
    withOutTaxRupee = 0.0;
    totalPrice = 0.0;
    finalTaxRupee = 0.0;

    double taxPercentage =
        getExpertServiceBaseSalonCategory?.tax?.toDouble() ?? 0.0;

    // Set tax variable for use in calculateTotalWithDiscount
    tax = getExpertServiceBaseSalonCategory?.tax?.toInt();

    for (int i = 0;
        i < (getExpertServiceBaseSalonCategory?.matchedServices?.length ?? 0);
        i++) {
      num servicePrice =
          getExpertServiceBaseSalonCategory?.matchedServices?[i].price ?? 0.0;
      double withTaxRupee = (servicePrice * taxPercentage) / 100;

      withOutTaxRupee += servicePrice;
      totalPrice += (servicePrice + withTaxRupee);
      finalTaxRupee += withTaxRupee;
    }

    log("Booking add WithOutTaxRupee :: $withOutTaxRupee");
    log("Booking add Total Price :: $totalPrice");
    log("Booking add FinalTaxRupee :: $finalTaxRupee");
    log("Booking add Tax Percentage :: $tax");

    // Fetch available coupons when booking amount is calculated
    if (withOutTaxRupee > 0) {
      String userId = Constant.storage.read<String>('userId') ?? "";
      getCouponApiCall(
        userId: userId,
        type: "2", // Type 2 for booking
        amount: withOutTaxRupee.toInt().toString(),
      );
    }

    update(
        [Constant.idServiceList, Constant.idBottomService, Constant.idConfirm]);
  }

  onBackStep() {
    if (currentStep > 0) {
      // If expert is pre-selected and we're at date/time step, go back to venue selection
      if (expertDetail != null && currentStep == 2) {
        stepCount = 0;
        currentStep = 0;
        log("Going back to venue selection from date/time step");
      } else {
        stepCount--;
        currentStep -= 1;
      }
    } else {
      Get.back();
    }
    update([Constant.idCurrentStep, Constant.idConfirm]);
  }

  Future<void> onConfirmButton(BuildContext context) async {
    final constant = Constant();
    final isLastStep = currentStep == constant.stepper().length - 1;
    if (isLastStep) {
      checkValue = false;

      // FIX Issue 4: Ensure total is recalculated with discount before showing dialog
      // This is critical when coupon is applied to ensure correct amount is displayed
      calculateTotalWithDiscount();

      // Check insufficient funds ONLY for wallet payment
      // Stripe, MTN MoMo, and cash on service continue normally (no wallet balance check)
      if (selectedPayment == "wallet") {
        if (totalPrice > double.parse(walletAmount.toString())) {
          log("Booking - Wallet insufficient, showing dialog");
          log("Booking - Required amount: $totalPrice, Current balance: $walletAmount");

          double deficit = totalPrice - double.parse(walletAmount.toString());
          String currencySymbol =
              Constant.storage.read<String>('currencySymbol') ?? "\$";

          Get.dialog(
            barrierColor: AppColors.blackColor.withOpacity(0.8),
            Dialog(
              backgroundColor: AppColors.transparent,
              shadowColor: AppColors.transparent,
              elevation: 0,
              child: InsufficientWalletRechargeDialog(
                currentBalance: double.parse(walletAmount.toString()),
                requiredBalance: totalPrice,
                deficit: deficit,
                currencySymbol: currencySymbol,
                onCancel: () {
                  Get.back(); // Close dialog
                },
                onRecharge: () async {
                  Get.back(); // Close dialog

                  String rechargeAmount = deficit.toStringAsFixed(2);

                  var result = await Get.toNamed(
                    AppRoutes.walletRecharge,
                    arguments: {
                      'amount': rechargeAmount,
                      'isFromBooking': true,
                      'bookingId': createBookingCategory?.data?.id,
                      'totalPrice': totalPrice,
                    },
                  );

                  if (result == 'continue_booking' || result == 'success') {
                    await walletScreenController.onGetWalletHistoryApiCall(
                      userId: Constant.storage.read<String>('userId') ?? "",
                      month: DateFormat('yyyy-MM').format(DateTime.now()),
                    );

                    await Future.delayed(const Duration(milliseconds: 500));

                    if (walletScreenController.getWalletHistoryModel != null) {
                      walletAmount =
                          walletScreenController.getWalletHistoryModel?.total ??
                              0.0;
                    }

                    if (totalPrice <= double.parse(walletAmount.toString())) {
                      Get.dialog(
                        barrierColor: AppColors.blackColor.withOpacity(0.8),
                        Dialog(
                          backgroundColor: AppColors.transparent,
                          shadowColor: AppColors.transparent,
                          elevation: 0,
                          child: const ConfirmDialog(),
                        ),
                      );
                    } else {
                      Utils.showToast(Get.context!,
                          "Wallet balance is still insufficient. Please recharge more or select another payment method.");
                      update([Constant.idStep3, Constant.idConfirm]);
                    }
                  }
                },
              ),
            ),
          );
        } else {
          Get.dialog(
            barrierColor: AppColors.blackColor.withOpacity(0.8),
            Dialog(
              backgroundColor: AppColors.transparent,
              shadowColor: AppColors.transparent,
              elevation: 0,
              child: const ConfirmDialog(),
            ),
          );
        }
      } else {
        // Stripe, MTN MoMo, Cash on service - continue normally without wallet check
        Get.dialog(
          barrierColor: AppColors.blackColor.withOpacity(0.8),
          Dialog(
            backgroundColor: AppColors.transparent,
            shadowColor: AppColors.transparent,
            elevation: 0,
            child: const ConfirmDialog(),
          ),
        );
      }

      log("----------Completed--------------");
    } else {
      // Clear any previous loading state before moving to next step
      isLoading1(false);

      stepCount++;
      currentStep += 1;

      final paymentStepIndex = Constant().stepper().length - 1;
      if (currentStep == paymentStepIndex) {
        await fetchSalonDetails();
        await splashController.refreshSettings();
        syncPaymentMethodsAfterSettingsRefresh();
      }

      // For Top Experts: Handle the new step flow
      if (expertDetail != null) {
        if (currentStep == 1) {
          // Just moved from venue selection to staff info display - no API call needed
          log("Top Experts: Moved to staff info display step");
        } else if (currentStep == 2) {
          // Moving from staff info to date/time - trigger booking API call
          log("Top Experts: Moving to date/time selection");
          _triggerBookingApiCall();
        }
      } else {
        // For regular salon bookings:
        // Step 0: Select Venue, Step 1: Select Expert, Step 2: Select Date/Time, Step 3: Payment
        if (currentStep == 1) {
          // Moving from venue selection to expert selection - ensure loading is cleared
          log("Regular Salon Booking: Moving to expert selection (step 1)");
          isLoading1(false);
        } else if (currentStep == 2) {
          // Validate that an expert is selected before proceeding to date/time step
          if (selectExpert < 0 ||
              getExpertServiceBaseSalonCategory?.data == null ||
              selectExpert >=
                  (getExpertServiceBaseSalonCategory!.data!.length)) {
            Utils.showToast(Get.context!, "desPleaseSelectExpert".tr);
            // Go back to previous step
            stepCount--;
            currentStep -= 1;
            isLoading1(false);
            update([
              Constant.idCurrentStep,
              Constant.idStep1,
              Constant.idProgressView
            ]);
            return;
          }
          // Moving to date/time selection - trigger booking API call
          log("Regular Salon Booking: Moving to date/time selection (step 2)");
          _triggerBookingApiCall();
        }
      }
    }
    update([
      Constant.idConfirm,
      Constant.idCurrentStep,
      Constant.idStep1,
      Constant.idStep3,
      Constant.idProgressView
    ]);
  }

  // Helper method to trigger booking API call
  _triggerBookingApiCall() async {
    try {
      // Ensure loading state is set before API call
      isLoading1(true);
      update([Constant.idProgressView]);

      // Get expert ID - for regular salon bookings, use selected expert from step 1
      String expertIdToUse = "";
      if (expertDetail != null) {
        // Expert pre-selected (Top Experts flow)
        expertIdToUse = expertDetail!;
        log("Using pre-selected expert ID (Top Experts): $expertIdToUse");
      } else if (selectExpert >= 0 &&
          getExpertServiceBaseSalonCategory?.data != null &&
          selectExpert < (getExpertServiceBaseSalonCategory!.data!.length)) {
        // Regular salon booking - use selected expert from step 1
        expertIdToUse =
            getExpertServiceBaseSalonCategory!.data![selectExpert].id ?? "";
        log("Using selected expert ID from step 1: $expertIdToUse (index: $selectExpert)");
      } else {
        // Fallback to stored expert ID
        expertIdToUse = Constant.storage.read<String>('expertDetail') != null
            ? Constant.storage.read<String>('expertDetail').toString()
            : Constant.storage.read<String>('expertId')?.toString() ?? "";
        log("Using fallback expert ID: $expertIdToUse");
      }

      if (expertIdToUse.isEmpty) {
        log("Error: No expert ID found. selectExpert: $selectExpert, expertDetail: $expertDetail");
        Utils.showToast(Get.context!, "desPleaseSelectExpert".tr);
        // Go back to previous step
        stepCount--;
        currentStep -= 1;
        isLoading1(false);
        update([
          Constant.idCurrentStep,
          Constant.idStep1,
          Constant.idProgressView
        ]);
        return;
      }

      log("Calling onGetBookingApiCall with expertId: $expertIdToUse, salonId: $salonId, date: $date");

      await onGetBookingApiCall(
        selectedDate: date,
        expertId: expertIdToUse,
        salonId: salonId.toString(),
      );

      formattedDate = date;
      splitBreakTime();
      onGetSlotsList();

      log("Get Booking Status :: ${getBookingModel?.status}");
      if (getBookingModel?.status == false) {
        Utils.showToast(Get.context!, getBookingModel?.message ?? "");
        // Ensure loading is cleared even if booking API returns false
        isLoading1(false);
      }

      rupee = (totalPrice.toDouble() + finalTaxRupee.toDouble());
      log("rupee :: $rupee");

      // Update UI after getting slots
      update([
        Constant.idUpdateSlots,
        Constant.idUpdateSlots0,
        Constant.idProgressView
      ]);
    } catch (e) {
      log("Error triggering booking API call: $e");
      log("Error stack trace: ${StackTrace.current}");
      Utils.showToast(
          Get.context!, "Error loading available slots: ${e.toString()}");
      // Ensure loading is cleared on error
      isLoading1(false);
      // Go back to previous step on error
      if (currentStep > 0) {
        stepCount--;
        currentStep -= 1;
      }
      update(
          [Constant.idProgressView, Constant.idCurrentStep, Constant.idStep1]);
    }
  }

  onStep1(int index) {
    if (selectExpert == index) {
      selectExpert = -1;
    } else {
      selectExpert = index;
    }

    log("-----------------------$index");
    update([Constant.idStep1, Constant.idProgressView, Constant.idConfirm]);
  }

  onExpertSelect() {
    expertDetail = Constant.storage.read("expertDetail");

    if (expertDetail != null) {
      for (int i = 0;
          i < (getExpertServiceBaseSalonCategory?.data?.length ?? 0);
          i++) {
        if (getExpertServiceBaseSalonCategory?.data?[i].id == expertDetail) {
          selectExpert = i;
          selectExpert = 0;
          selectedExpertDataList
              .add(getExpertServiceBaseSalonCategory?.data?[i].id);
          selectedExpertDataList
              .add(getExpertServiceBaseSalonCategory?.data?[i].fname);
          selectedExpertDataList
              .add(getExpertServiceBaseSalonCategory?.data?[i].lname);
          selectedExpertDataList
              .add(getExpertServiceBaseSalonCategory?.data?[i].image);
          selectedExpertDataList
              .add(getExpertServiceBaseSalonCategory?.data?[i].review);
          selectedExpertDataList
              .add(getExpertServiceBaseSalonCategory?.data?[i].reviewCount);

          // Store salon name and ID for address fetching
          salonName = getExpertServiceBaseSalonCategory?.data?[i].salon;

          log("selectedExpertIndices :: $selectedExpertDataList");
          log("salonName (ID) :: $salonName");
          break;
        }
      }
    }
  }

  // Fetch actual salon details including address
  Future<void> fetchSalonDetails() async {
    if (salonId == null) return;

    try {
      isLoading1(true);

      final queryString = "salonId=$salonId";
      final url = Uri.parse(
          '${ApiConstant.BASE_URL}${ApiConstant.getSalonDetail}$queryString');

      log("Fetch Salon Details Url :: $url");

      final headers = {
        "key": ApiConstant.SECRET_KEY,
        'Content-Type': 'application/json'
      };

      final response = await http.get(url, headers: headers);

      log("Fetch Salon Details StatusCode :: ${response.statusCode}");
      log("Fetch Salon Details Body :: ${response.body}");

      if (response.statusCode == 200) {
        final jsonResponse = jsonDecode(response.body);
        getSalonDetailCategory = GetSalonDetailModel.fromJson(jsonResponse);

        // Build the actual salon address
        final addressDetails = getSalonDetailCategory?.salon?.addressDetails;
        if (addressDetails != null) {
          salonAddress =
              "${addressDetails.addressLine1 ?? ''}, ${addressDetails.landMark ?? ''}, ${addressDetails.city ?? ''}, ${addressDetails.state ?? ''}, ${addressDetails.country ?? ''}";
          // Clean up extra commas and spaces
          salonAddress = salonAddress
              ?.replaceAll(RegExp(r',\s*,'), ',')
              .replaceAll(RegExp(r'^,\s*|,\s*$'), '');
          log("Real Salon Address :: $salonAddress");
        }

        update([Constant.idProgressView, Constant.idConfirm, Constant.idStep3]);
        setDefaultPaymentMethod();
      }
    } catch (e) {
      log("Error fetching salon details: $e");
      // Fallback to a generic address if API fails
      salonAddress = "Salon Address";
    } finally {
      isLoading1(false);
    }
  }

  splitBreakTime() {
    breakStartTime = getBookingModel?.salonTime?.breakStartTime;
    breakEndTime = getBookingModel?.salonTime?.breakEndTime;
  }

  onGetSlotsList() {
    morningSlots.clear();
    afternoonSlots.clear();

    // Reset flags to default values
    hasMorningSlots = true;
    hasAfternoonSlots = true;

    totalDuration = getBookingModel?.salonTime?.time?.toInt();
    breakStartTimes = breakStartTime ?? "";
    breakEndTimes = breakEndTime ?? "";

    for (var i = 0;
        i < (getBookingModel?.allSlots?.morning?.length ?? 0);
        i++) {
      morningSlots.add(getBookingModel?.allSlots?.morning?[i] ?? "");
    }

    for (var i = 0;
        i < (getBookingModel?.allSlots?.evening?.length ?? 0);
        i++) {
      afternoonSlots.add(getBookingModel?.allSlots?.evening?[i] ?? "");
    }

    // Only call sublist if list has more than 1 element to avoid range error
    if (afternoonSlots.length > 1) {
      afternoonSlots = afternoonSlots.sublist(1);
    }

    log("Morning Slot :: $morningSlots");
    log("Afternoon Slot :: $afternoonSlots");

    update([Constant.idUpdateSlots, Constant.idProgressView]);
  }

  bool isBreakTime(String slot) {
    DateTime slotTime = DateFormat('hh:mm a').parse(slot);
    DateTime breakStartTime = DateFormat('hh:mm a').parse(breakStartTimes);
    DateTime breakEndTime = DateFormat('hh:mm a').parse(breakEndTimes);

    return slotTime.isAfter(breakStartTime) && slotTime.isBefore(breakEndTime);
  }

  void addSlotsUntilTime(DateTime targetTime) {
    selectedSlotsList.clear();
    log("object :: $targetTime");
    DateTime selectedSlotTime = DateFormat('hh:mm a').parse(selectedSlot);

    selectedSlotsList.add(selectedSlot);

    int iterations = ((targetTime.hour * 60 + targetTime.minute) -
            (selectedSlotTime.hour * 60 + selectedSlotTime.minute)) ~/
        totalDuration!;
    log("iterations :: $iterations");

    for (int i = 0; i < iterations; i++) {
      selectedSlotTime =
          selectedSlotTime.add(Duration(minutes: totalDuration!.toInt()));

      if (isBreakTime(DateFormat('hh:mm a').format(selectedSlotTime))) {
        continue;
      }

      if (selectedSlotTime.isAtSameMomentAs(targetTime)) {
        break;
      }

      selectedSlotsList.add(DateFormat('hh:mm a').format(selectedSlotTime));
    }
  }

  List<DateTime> getDisabledDates() {
    DateTime currentDate = DateTime.now();
    List<DateTime> disabledDates = [];

    for (int i = 0; i < currentDate.day - 1; i++) {
      disabledDates.add(currentDate.subtract(Duration(days: i + 1)));
    }

    return disabledDates;
  }

  void disableSlot(String date, String slot) {
    if (!disabledSlotsMap.containsKey(date)) {
      disabledSlotsMap[date] = {};
    }
    disabledSlotsMap[date]?.add(slot);
  }

  bool isSlotDisabled(String date, String slot) {
    return disabledSlotsMap[date]?.contains(slot) ?? false;
  }

  selectSlot(String slot) {
    selectedSlot = slot;
    DateTime selectedDateTime = DateFormat('hh:mm a').parse(selectedSlot);
    DateTime targetTime =
        selectedDateTime.add(Duration(minutes: totalMinute?.toInt() ?? 0));
    addSlotsUntilTime(targetTime);

    slotsString = selectedSlotsList.join(',');
    log("Slots String :: $slotsString");
    log("Slots String :: $selectedSlotsList");
    update(
        [Constant.idUpdateSlots0, Constant.idConfirm, Constant.idUpdateSlots]);
  }

  onStep3(String value) async {
    // No check here - user selects payment method freely. Insufficient funds check
    // happens only in onConfirmButton when user clicks Confirm.
    selectedPayment = value;
    update([Constant.idStep3, Constant.idConfirm]);
  }

  onGetExpertServiceBasedSalonApiCall(
      {required String serviceId, required String salonId}) async {
    try {
      isLoading1(true);
      update([Constant.idProgressView, Constant.idSelectBranch]);

      final url = Uri.parse(
          '${ApiConstant.BASE_URL}${ApiConstant.getExpertServiceBasedSalon}?serviceId=$serviceId&salonId=$salonId');

      log("Get Expert Service Based Salon Url :: $url");

      final headers = {
        "key": ApiConstant.SECRET_KEY,
        'Content-Type': 'application/json'
      };
      log("Get Expert Service Based Salon Headers :: $headers");

      final response = await http.get(url, headers: headers);

      log("Get Expert Service Based Salon StatusCode :: ${response.statusCode}");
      log("Get Expert Service Based Salon Body :: ${response.body}");

      if (response.statusCode == 200) {
        final jsonResponse = jsonDecode(response.body);
        getExpertServiceBaseSalonCategory =
            GetExpertServiceBaseSalonModel.fromJson(jsonResponse);
      }
    } on AppException catch (exception) {
      Utils.showToast(Get.context!, exception.message);
    } catch (e) {
      log("Error call Get Expert Service Based Salon Api :: $e");
    } finally {
      isLoading1(false);
      update([Constant.idProgressView, Constant.idSelectBranch]);
    }
  }

  onGetBookingApiCall(
      {required String selectedDate,
      required String expertId,
      required String salonId}) async {
    try {
      isLoading1(true);
      update([
        Constant.idProgressView,
        Constant.idUpdateSlots,
        Constant.idUpdateSlots0
      ]);

      final queryParameters = {
        "date": selectedDate,
        "expertId": expertId,
        "salonId": salonId
      };

      log("Get Booking Params :: $queryParameters");

      String queryString = Uri(queryParameters: queryParameters).query;

      final url = Uri.parse(
          ApiConstant.BASE_URL + ApiConstant.getBooking + queryString);

      log("Get Booking Url :: $url");

      final headers = {"key": ApiConstant.SECRET_KEY};
      log("Get Booking Headers :: $headers");

      final response = await http.get(url, headers: headers);

      log("Get Booking StatusCode :: ${response.statusCode}");
      log("Get Booking Body :: ${response.body}");

      if (response.statusCode == 200) {
        final jsonResponse = jsonDecode(response.body);
        getBookingModel = GetBookingModel.fromJson(jsonResponse);
      }
    } on AppException catch (exception) {
      Utils.showToast(Get.context!, exception.message);
    } catch (e) {
      log("Error call Get Booking Api :: $e");
      Utils.showToast(Get.context!, getBookingModel?.message.toString() ?? "");
    } finally {
      isLoading1(false);
      update([
        Constant.idProgressView,
        Constant.idUpdateSlots,
        Constant.idUpdateSlots0
      ]);
    }
  }

  onGetCheckBookingApiCall({
    required String userId,
    required String expertId,
    required String date,
    required String time,
    required String serviceId,
    required double amount,
    required int withoutTax,
    required String salonId,
  }) async {
    try {
      isLoading(true);
      update([Constant.idProgressView]);

      final headers = {
        "key": ApiConstant.SECRET_KEY,
        'Content-Type': 'application/json'
      };
      log("Get Check Booking Headers :: $headers");

      final url = Uri.parse(ApiConstant.BASE_URL + ApiConstant.checkBooking);
      var request = http.Request('GET', url);

      log("Get Check Booking Url :: $request");

      request.body = json.encode({
        "userId": userId,
        "expertId": expertId,
        "serviceId": serviceId,
        "salonId": salonId,
        "date": date,
        "time": time,
        "amount": amount,
        "withoutTax": withoutTax
      });

      log("Get Check Booking Body :: ${request.body}");

      request.headers.addAll(headers);

      http.StreamedResponse response = await request.send();

      log("Get Check Booking Status Code :: ${response.statusCode}");

      if (response.statusCode == 200) {
        final String bookingCategory = await response.stream.bytesToString();

        log("Get Check Booking Response :: $bookingCategory");
        getCheckBookingCategory =
            GetCheckBookingModel.fromJson(json.decode(bookingCategory));
      }
    } on AppException catch (exception) {
      Utils.showToast(Get.context!, exception.message);
    } catch (e) {
      log("Error call Get Check Booking Api :: $e");
      Utils.showToast(
          Get.context!, getCheckBookingCategory?.status?.toString() ?? "");
    } finally {
      isLoading(false);
      update([Constant.idProgressView]);
    }
  }

  onCreateBookingApiCall({
    required String userId,
    required String expertId,
    required String serviceId,
    required String salonId,
    required String date,
    required String time,
    required double amount,
    required double withoutTax,
    required String paymentType,
    required int atPlace,
    required String address,
  }) async {
    try {
      isLoading(true);
      update([Constant.idProgressView]);

      // CRITICAL: Recalculate amount right before sending to ensure accuracy
      // This matches the backend calculation exactly
      // Backend calculation flow:
      // 1. taxAmount = (withoutTax * tax) / 100
      // 2. withTaxAmount = (taxAmount + withoutTax).toFixed(2) [STRING]
      // 3. If coupon: discountAmount = calculated from Math.floor(withoutTax)
      // 4. totalAmount = parseFloat(withTaxAmount) - discountAmount [NUMBER]
      // 5. totalAmountString = parseFloat(totalAmount).toFixed(2) [STRING]
      // 6. bookingAmountString = parseFloat(bookingAmount).toFixed(2) [STRING]
      // 7. Compare: totalAmountString !== bookingAmountString
      calculateTotalWithDiscount();

      // Use the recalculated totalPrice as the final amount
      // Ensure it's properly formatted to 2 decimal places to match backend expectation
      // Backend does: parseFloat(bookingAmount).toFixed(2) for comparison
      // So we need to ensure our amount, when converted to string with .toFixed(2), matches
      double finalAmount = double.parse(totalPrice.toStringAsFixed(2));

      // Log for debugging - this should match backend calculation
      log("Create Booking - Final calculation check:");
      log("  - withOutTaxRupee: $withOutTaxRupee");
      log("  - tax: $tax");
      log("  - finalTaxRupee: $finalTaxRupee");
      log("  - withTaxAmount: ${(finalTaxRupee + withOutTaxRupee).toStringAsFixed(2)}");
      log("  - couponDiscountAmount: $couponDiscountAmount");
      log("  - totalPrice: $totalPrice");
      log("  - finalAmount: $finalAmount");
      log("  - finalAmount.toFixed(2): ${finalAmount.toStringAsFixed(2)}");

      // FIX Issue 1 & 3: Prepare coupon ID - CRITICAL validation when discount is applied
      // If discount is applied, we MUST have a coupon ID, otherwise backend will reject with "book failed"
      String? couponIdToSend = selectedCouponId;

      // If discount is applied but no coupon ID, try to find it
      if (couponDiscountAmount > 0 &&
          (couponIdToSend == null || couponIdToSend.isEmpty)) {
        log("Create Booking - ⚠️ CRITICAL: Discount applied (${couponDiscountAmount}) but coupon ID missing!");
        log("Create Booking - Attempting to find coupon ID to prevent 'book failed' error...");

        // First, try to find in existing coupon list
        if (manualCouponCode != null && getCouponModel?.data != null) {
          for (var coupon in getCouponModel!.data!) {
            if (coupon.code?.toUpperCase() == manualCouponCode!.toUpperCase()) {
              couponIdToSend = coupon.id;
              selectedCouponId = coupon.id;
              log("Create Booking - ✅ Found coupon ID in existing list: $couponIdToSend");
              break;
            }
          }
        }

        // If still not found, try fetching coupons
        if ((couponIdToSend == null || couponIdToSend.isEmpty) &&
            withOutTaxRupee > 0) {
          log("Create Booking - Coupon ID not found in list, fetching coupons...");
          try {
            String userId = Constant.storage.read<String>('userId') ?? "";
            if (userId.isNotEmpty) {
              await getCouponApiCall(
                userId: userId,
                type: "2", // Type 2 for booking
                amount: withOutTaxRupee.toInt().toString(),
              );

              // Try finding again after fetch
              if (manualCouponCode != null && getCouponModel?.data != null) {
                for (var coupon in getCouponModel!.data!) {
                  if (coupon.code?.toUpperCase() ==
                      manualCouponCode!.toUpperCase()) {
                    couponIdToSend = coupon.id;
                    selectedCouponId = coupon.id;
                    log("Create Booking - ✅ Found coupon ID after fetch: $couponIdToSend");
                    break;
                  }
                }
              }
            }
          } catch (e) {
            log("Create Booking - Error fetching coupons: $e");
          }
        }

        // FIX Issue 1: CRITICAL - If discount is applied but still no coupon ID, prevent booking
        // This will cause backend to return "book failed - Amount mismatch"
        if (couponIdToSend == null || couponIdToSend.isEmpty) {
          log("Create Booking - ❌ ERROR: Discount applied (${couponDiscountAmount}) but coupon ID cannot be found!");
          log("Create Booking - ❌ Backend will reject this booking with 'book failed' error");
          log("Create Booking - ❌ Resetting coupon to prevent booking failure...");

          // Reset coupon and recalculate without discount
          resetCoupon();
          calculateTotalWithDiscount();

          // Clear loading state
          isLoading(false);
          update([
            Constant.idProgressView,
            Constant.idGetCoupon,
            Constant.idApplyCoupon
          ]);

          // Show error to user
          Utils.showToast(Get.context!,
              "Coupon validation failed. The coupon may have expired or is no longer valid. Please remove it and try again.");

          // Don't proceed with booking - it will fail anyway
          return;
        }
      } else if (couponIdToSend == null &&
          manualCouponCode != null &&
          getCouponModel?.data != null) {
        // If no discount but manual code exists, try to find it (for logging purposes)
        for (var coupon in getCouponModel!.data!) {
          if (coupon.code?.toUpperCase() == manualCouponCode!.toUpperCase()) {
            couponIdToSend = coupon.id;
            selectedCouponId = coupon.id;
            log("Create Booking - Found coupon ID for manual code (no discount): $couponIdToSend");
            break;
          }
        }
      }

      log("Create Booking - Final couponIdToSend: $couponIdToSend");
      log("Create Booking - couponDiscountAmount: $couponDiscountAmount");
      log("Create Booking - manualCouponCode: $manualCouponCode");

      // CRITICAL VALIDATION: If discount is applied, coupon ID MUST be present
      if (couponDiscountAmount > 0 &&
          (couponIdToSend == null || couponIdToSend.isEmpty)) {
        log("Create Booking - ❌❌❌ CRITICAL ERROR: Discount applied but coupon ID is missing!");
        log("Create Booking - ❌ This WILL cause 'book failed - Amount mismatch'");
        log("Create Booking - ❌ Frontend sends: $finalAmount (with discount)");
        log("Create Booking - ❌ Backend expects: ${(finalAmount + couponDiscountAmount).toStringAsFixed(2)} (without discount, no couponId)");
        log("Create Booking - ❌ Resetting coupon to prevent booking failure...");

        // Reset coupon and recalculate without discount
        resetCoupon();
        calculateTotalWithDiscount();

        // Clear loading state
        isLoading(false);
        update([
          Constant.idProgressView,
          Constant.idGetCoupon,
          Constant.idApplyCoupon
        ]);

        // Show error to user
        Utils.showToast(Get.context!,
            "Coupon validation failed. The coupon may have expired or is no longer valid. Please remove it and try again.");

        // Don't proceed with booking - it will fail anyway
        return;
      }

      // Build request body - CRITICAL: Include couponId if discount is applied
      Map<String, dynamic> requestBody = {
        "userId": userId,
        "expertId": expertId,
        "serviceId": serviceId,
        "salonId": salonId,
        "date": date,
        "time": time,
        "amount": finalAmount,
        "withoutTax": withoutTax,
        "paymentType": paymentType,
        "atPlace": atPlace,
        "address": address,
      };

      // CRITICAL: If discount is applied, coupon ID MUST be included
      // If it's missing, we've already returned early above, but double-check here as final safeguard
      if (couponDiscountAmount > 0) {
        if (couponIdToSend != null && couponIdToSend.isNotEmpty) {
          requestBody["couponId"] = couponIdToSend;
          log("Create Booking - ✅ Including couponId in request: $couponIdToSend");
        } else {
          // This should never happen due to validation above, but if it does, prevent booking
          log("Create Booking - ❌❌❌ FATAL: Discount applied but couponId is missing in request body!");
          log("Create Booking - ❌ This will cause 'book failed' error");
          log("Create Booking - ❌ Resetting coupon and preventing booking...");

          // Reset coupon and recalculate
          resetCoupon();
          calculateTotalWithDiscount();

          // Clear loading state
          isLoading(false);
          update([
            Constant.idProgressView,
            Constant.idGetCoupon,
            Constant.idApplyCoupon
          ]);

          // Show error
          Utils.showToast(Get.context!,
              "Coupon validation error. Please remove the coupon and try again.");

          // Don't proceed with booking
          return;
        }
      } else if (couponIdToSend != null && couponIdToSend.isNotEmpty) {
        // No discount but coupon ID exists (shouldn't happen, but include it anyway)
        requestBody["couponId"] = couponIdToSend;
        log("Create Booking - Including couponId (no discount): $couponIdToSend");
      }

      final body = json.encode(requestBody);

      log("Create Booking - ========== FINAL REQUEST ==========");
      log("Create Booking - selectedCouponId: $selectedCouponId");
      log("Create Booking - couponIdToSend: $couponIdToSend");
      log("Create Booking - couponDiscountAmount: $couponDiscountAmount");
      log("Create Booking - finalAmount: $finalAmount");
      log("Create Booking - amount (original param): $amount");
      log("Create Booking - withoutTax: $withoutTax");
      log("Create Booking - withOutTaxRupee: $withOutTaxRupee");
      log("Create Booking - finalTaxRupee: $finalTaxRupee");
      log("Create Booking - totalPrice: $totalPrice");
      log("Create Booking - Has couponId in body: ${couponIdToSend != null && couponIdToSend.isNotEmpty}");
      log("Create Booking Body :: $body");
      log("Create Booking - ===================================");

      final url = Uri.parse(ApiConstant.BASE_URL + ApiConstant.createBooking);
      log("Create Booking Url :: $url");

      final headers = {
        "key": ApiConstant.SECRET_KEY,
        'Content-Type': 'application/json'
      };

      final response = await http.post(url, headers: headers, body: body);

      log("Create Booking Status Code :: ${response.statusCode}");
      log("Create Booking Response :: ${response.body}");

      if (response.statusCode == 200) {
        final jsonResponse = jsonDecode(response.body);
        createBookingCategory = CreateBookingModel.fromJson(jsonResponse);

        // Check if booking failed due to insufficient wallet balance
        // Only show insufficient wallet dialog when user selected WALLET payment.
        // For Stripe, MTN MoMo, Cash on service - pay directly without wallet check.
        if (selectedPayment == "wallet" &&
            jsonResponse['status'] == false &&
            jsonResponse['insufficientWallet'] == true) {
          log("Booking failed due to insufficient wallet balance");

          try {
            // Use global walletAmount instead of API response to ensure synchronization
            final currentBalance = (walletAmount ?? 0.0).toDouble();
            final requiredBalance =
                (jsonResponse['requiredBalance'] ?? totalPrice).toDouble();
            final deficit = (requiredBalance - currentBalance).toDouble();

            // Get currency symbol from settings
            final SplashController splashController =
                Get.find<SplashController>();
            final currencySymbol =
                splashController.settingCategory?.setting?.currencySymbol ?? "";

            // Show insufficient wallet dialog
            Get.dialog(
              barrierColor: AppColors.blackColor.withOpacity(0.8),
              Dialog(
                backgroundColor: AppColors.transparent,
                shadowColor: AppColors.transparent,
                elevation: 0,
                child: InsufficientWalletDialog(
                  currentBalance: currentBalance,
                  requiredBalance: requiredBalance,
                  deficit: deficit,
                  currencySymbol: currencySymbol,
                ),
              ),
            );

            // Don't show toast for this error as we're showing a dialog
            return;
          } catch (e) {
            log("Error parsing insufficient wallet response: $e");
            // Fall through to show toast if parsing fails
          }
        }
      }

      // Check if booking failed due to inactive/invalid coupon
      if (createBookingCategory?.status == false) {
        String errorMessage = createBookingCategory?.message.toString() ?? "";

        // Also check error message for insufficient wallet (fallback)
        // Only show insufficient wallet dialog when user selected WALLET payment.
        if (selectedPayment == "wallet" &&
            (errorMessage.toLowerCase().contains("insufficient wallet") ||
                errorMessage.toLowerCase().contains("solde insuffisant") ||
                errorMessage.toLowerCase().contains("minimum balance"))) {
          log("Booking failed due to insufficient wallet balance (detected from message)");

          // Try to parse balance details from error message or use defaults
          try {
            final jsonResponse = jsonDecode(response.body);
            // Use global walletAmount instead of API response to ensure synchronization
            final currentBalance = (walletAmount ?? 0.0).toDouble();
            final requiredBalance =
                (jsonResponse['requiredBalance'] ?? totalPrice).toDouble();
            final deficit = (requiredBalance - currentBalance).toDouble();

            // Get currency symbol from settings
            final SplashController splashController =
                Get.find<SplashController>();
            final currencySymbol =
                splashController.settingCategory?.setting?.currencySymbol ?? "";

            // Show insufficient wallet dialog
            Get.dialog(
              barrierColor: AppColors.blackColor.withOpacity(0.8),
              Dialog(
                backgroundColor: AppColors.transparent,
                shadowColor: AppColors.transparent,
                elevation: 0,
                child: InsufficientWalletDialog(
                  currentBalance: currentBalance,
                  requiredBalance: requiredBalance,
                  deficit: deficit,
                  currencySymbol: currencySymbol,
                ),
              ),
            );

            // Don't show toast for this error as we're showing a dialog
            return;
          } catch (e) {
            log("Error parsing insufficient wallet response: $e");
            // Fall through to show toast if parsing fails
          }
        }

        // If error is about inactive/invalid coupon, reset the coupon
        if (errorMessage.toLowerCase().contains("inactive coupon") ||
            errorMessage.toLowerCase().contains("invalid coupon")) {
          log("Booking failed due to inactive/invalid coupon. Resetting coupon...");
          resetCoupon();
          // Recalculate total without coupon
          calculateTotalWithDiscount();
          update([Constant.idGetCoupon, Constant.idApplyCoupon]);
        }
      }

      Utils.showToast(
          Get.context!, createBookingCategory?.message.toString() ?? "");
    } on AppException catch (exception) {
      Utils.showToast(Get.context!, exception.message);
    } catch (e) {
      log("Error call Create Booking Api :: $e");
    } finally {
      isLoading(false);
      update([Constant.idProgressView]);
    }
  }

  //----------- Coupon API Methods -----------//
  getCouponApiCall(
      {required String userId,
      required String type,
      required String amount}) async {
    try {
      isLoading(true);
      update([Constant.idProgressView, Constant.idGetCoupon, Constant.idApplyCoupon]);

      final queryParameters = {
        "userId": userId,
        "type": type,
        "amount": amount,
      };

      log("Get Coupon Params :: $queryParameters");

      String queryString = Uri(queryParameters: queryParameters).query;

      final url =
          Uri.parse(ApiConstant.BASE_URL + ApiConstant.getCoupon + queryString);
      log("Get Coupon Url :: $url");

      final headers = {
        "key": ApiConstant.SECRET_KEY,
        'Content-Type': 'application/json'
      };
      log("Get Coupon Headers :: $headers");

      final response = await http.get(url, headers: headers);

      log("Get Coupon Status Code :: ${response.statusCode}");
      log("Get Coupon Response :: ${response.body}");

      if (response.statusCode == 200) {
        final jsonResponse = jsonDecode(response.body);
        getCouponModel = GetCouponModel.fromJson(jsonResponse);
      }

      log("Get Coupon Api Call Successfully");
    } on AppException catch (exception) {
      Utils.showToast(Get.context!, exception.message);
    } catch (e) {
      log("Error call Get Coupon Api :: $e");
    } finally {
      isLoading(false);
      update([Constant.idProgressView, Constant.idGetCoupon, Constant.idApplyCoupon]);
    }
  }

  validateCouponApiCall(
      {required String userId,
      required String couponId,
      required String type,
      required String amount}) async {
    try {
      isLoading(true);
      update([Constant.idProgressView, Constant.idGetCoupon, Constant.idApplyCoupon]);

      final queryParameters = {
        "userId": userId,
        "couponId": couponId,
        "type": type,
        "amount": amount,
      };

      log("Validate Coupon Params :: $queryParameters");

      String queryString = Uri(queryParameters: queryParameters).query;

      final url = Uri.parse(
          ApiConstant.BASE_URL + ApiConstant.validateCoupon + queryString);
      log("Validate Coupon Url :: $url");

      final headers = {
        "key": ApiConstant.SECRET_KEY,
        'Content-Type': 'application/json'
      };

      final response = await http.get(url, headers: headers);

      log("Validate Coupon Status Code :: ${response.statusCode}");
      log("Validate Coupon Response :: ${response.body}");

      if (response.statusCode == 200) {
        final jsonResponse = jsonDecode(response.body);
        if (jsonResponse['status'] == true) {
          couponDiscountAmount = (jsonResponse['data'] ?? 0.0).toDouble();
          calculateTotalWithDiscount();
          return true;
        } else {
          Utils.showToast(
              Get.context!, jsonResponse['message'] ?? "Invalid coupon");
          return false;
        }
      }
      return false;
    } on AppException catch (exception) {
      Utils.showToast(Get.context!, exception.message);
      return false;
    } catch (e) {
      log("Error call Validate Coupon Api :: $e");
      Utils.showToast(Get.context!, "desErrorValidatingCoupon".tr);
      return false;
    } finally {
      isLoading(false);
      update([Constant.idProgressView, Constant.idGetCoupon, Constant.idApplyCoupon]);
    }
  }

  onSelectCoupon(int index) async {
    if (getCouponModel?.data == null ||
        index >= (getCouponModel?.data?.length ?? 0)) {
      return;
    }

    final coupon = getCouponModel!.data![index];
    String userId = Constant.storage.read<String>('userId') ?? "";

    if (applyCoupon == index) {
      // Deselect coupon
      applyCoupon = -1;
      selectedCouponId = null;
      couponDiscountAmount = 0.0;
      calculateTotalWithDiscount();
    } else {
      // Select and validate coupon
      applyCoupon = index;
      selectedCouponId = coupon.id;

      log("onSelectCoupon - Coupon selected:");
      log("  - Coupon ID: ${coupon.id}");
      log("  - Coupon Code: ${coupon.code}");
      log("  - selectedCouponId: $selectedCouponId");

      bool isValid = await validateCouponApiCall(
        userId: userId,
        couponId: coupon.code ?? "",
        type: "2", // Type 2 for booking
        amount: withOutTaxRupee.toInt().toString(),
      );

      if (!isValid) {
        applyCoupon = -1;
        selectedCouponId = null;
        couponDiscountAmount = 0.0;
      } else {
        log("onSelectCoupon - Coupon validated successfully");
        log("  - Discount Amount: $couponDiscountAmount");
      }
    }

    update([Constant.idGetCoupon, Constant.idApplyCoupon]);
  }

  // Apply manually entered coupon code
  onApplyManualCouponCode() async {
    String couponCode = couponCodeController.text.trim().toUpperCase();

    if (couponCode.isEmpty) {
      Utils.showToast(Get.context!, "desEnterCouponCode".tr);
      return;
    }

    String userId = Constant.storage.read<String>('userId') ?? "";

    // Clear any previously selected coupon from list
    applyCoupon = -1;
    selectedCouponId = null;
    manualCouponCode = couponCode;

    log("onApplyManualCouponCode - Applying coupon code: $couponCode");

    bool isValid = await validateCouponApiCall(
      userId: userId,
      couponId: couponCode,
      type: "2", // Type 2 for booking
      amount: withOutTaxRupee.toInt().toString(),
    );

    if (!isValid) {
      manualCouponCode = null;
      couponCodeController.clear();
      Utils.showToast(
          Get.context!, "Invalid coupon code. Please check and try again.");
    } else {
      log("onApplyManualCouponCode - Coupon validated successfully");
      log("  - Discount Amount: $couponDiscountAmount");

      // CRITICAL FIX: Must find coupon ID after validation
      // First, try to find in existing list
      if (getCouponModel?.data != null) {
        for (int i = 0; i < getCouponModel!.data!.length; i++) {
          if (getCouponModel!.data![i].code?.toUpperCase() == couponCode) {
            selectedCouponId = getCouponModel!.data![i].id;
            applyCoupon = i;
            log("onApplyManualCouponCode - ✅ Found coupon in list, ID: $selectedCouponId");
            break;
          }
        }
      }

      // If coupon not found in list, fetch coupon list and try again
      // This is CRITICAL - without coupon ID, booking will fail with "book failed"
      if (selectedCouponId == null || selectedCouponId!.isEmpty) {
        log("onApplyManualCouponCode - ⚠️ Coupon not found in current list, fetching coupons...");

        // Fetch coupon list to find the ID
        await getCouponApiCall(
          userId: userId,
          type: "2", // Type 2 for booking
          amount: withOutTaxRupee.toInt().toString(),
        );

        // Try finding again after fetch
        if (getCouponModel?.data != null) {
          for (int i = 0; i < getCouponModel!.data!.length; i++) {
            if (getCouponModel!.data![i].code?.toUpperCase() == couponCode) {
              selectedCouponId = getCouponModel!.data![i].id;
              applyCoupon = i;
              log("onApplyManualCouponCode - ✅ Found coupon after fetch, ID: $selectedCouponId");
              break;
            }
          }
        }

        // If still not found, this is a problem - coupon is valid but not in available list
        // This might happen if coupon was just created or has special conditions
        if (selectedCouponId == null || selectedCouponId!.isEmpty) {
          log("onApplyManualCouponCode - ⚠️ WARNING: Coupon validated but ID not found in list!");
          log("onApplyManualCouponCode - ⚠️ This may cause 'book failed' error if coupon ID is not found during booking");
          // We'll try to find it again during booking creation
        }
      }

      if (selectedCouponId != null && selectedCouponId!.isNotEmpty) {
        Utils.showToast(Get.context!, "desCouponApplied".tr);
      } else {
        log("onApplyManualCouponCode - ⚠️ Coupon applied but ID not found - booking may fail");
      }
    }

    update([Constant.idGetCoupon, Constant.idApplyCoupon]);
  }

  // Remove manually entered coupon
  onRemoveManualCoupon() {
    couponCodeController.clear();
    manualCouponCode = null;
    selectedCouponId = null;
    applyCoupon = -1;
    couponDiscountAmount = 0.0;
    calculateTotalWithDiscount();
    update([Constant.idGetCoupon, Constant.idApplyCoupon]);
  }

  calculateTotalWithDiscount() {
    // Match backend calculation exactly:
    // Backend: taxAmount = (req.body.withoutTax * global.settingJSON.tax) / 100
    // Backend: withTaxAmount = (taxAmount + req.body.withoutTax).toFixed(2) [STRING]
    // Backend: if coupon: discountAmount calculated from Math.floor(parseFloat(withoutTax))
    // Backend: totalAmount = withTaxAmount - discountAmount [NUMBER]
    // Backend: totalAmountString = parseFloat(totalAmount).toFixed(2) [STRING]
    // Backend: bookingAmountString = parseFloat(bookingAmount).toFixed(2) [STRING]
    // Backend: compares totalAmountString !== bookingAmountString

    // Step 1: Calculate tax - matching backend exactly
    // Backend uses full withoutTax (with decimals) for tax calculation
    if (tax != null && tax! > 0) {
      finalTaxRupee = (withOutTaxRupee * tax!) / 100;
    } else {
      finalTaxRupee = 0.0;
    }

    // Step 2: Calculate withTaxAmount - matching backend: (taxAmount + withoutTax).toFixed(2)
    // Backend converts this to string, then uses it in arithmetic which converts back to number
    double withTaxAmountNum = finalTaxRupee + withOutTaxRupee;
    // Apply .toFixed(2) like backend does, then parse back to match precision
    String withTaxAmountStr = withTaxAmountNum.toStringAsFixed(2);
    double withTaxAmount = double.parse(withTaxAmountStr);

    // Step 3: Apply discount - CRITICAL FIX
    // Backend calculates discount using Math.floor(parseFloat(withoutTax)) to match validateCoupon
    // validateCoupon receives integer from frontend (toInt().toString())
    // So discount is calculated with integer part of withoutTax
    // We need to ensure couponDiscountAmount matches what backend will calculate
    // The couponDiscountAmount comes from validateCoupon API which uses integer
    // So it should already be correct, but we apply it to the full withTaxAmount

    double calculatedTotalAmount = withTaxAmount - couponDiscountAmount;
    if (calculatedTotalAmount < 0) calculatedTotalAmount = 0;

    // Step 4: The backend compares totalAmount (NUMBER) with bookingAmount (STRING)
    // Since 8.5 !== "8.50" is TRUE in strict comparison, we need to ensure
    // our amount, when sent and converted to string with .toFixed(2), matches
    // what the backend calculates. The backend calculates totalAmount as a number,
    // so we need to send the amount that, when the backend does .toFixed(2) on it,
    // produces the same string as totalAmount.toFixed(2) would.

    // However, the backend bug is that it compares NUMBER !== STRING.
    // To work around this, we need to ensure the numeric value matches exactly.
    // The backend's totalAmount after subtraction is a number, so we send that number.
    // When backend does req.body.amount.toFixed(2), it should match totalAmount.toFixed(2).

    // Store the calculated amount (this is what backend will calculate)
    totalPriceAfterDiscount = calculatedTotalAmount;
    totalPrice = calculatedTotalAmount;

    log("calculateTotalWithDiscount - withOutTaxRupee: $withOutTaxRupee");
    log("calculateTotalWithDiscount - tax percentage: $tax");
    log("calculateTotalWithDiscount - finalTaxRupee: $finalTaxRupee");
    log("calculateTotalWithDiscount - withTaxAmount (calculated): $withTaxAmount");
    log("calculateTotalWithDiscount - withTaxAmount (string format): $withTaxAmountStr");
    log("calculateTotalWithDiscount - couponDiscountAmount: $couponDiscountAmount");
    log("calculateTotalWithDiscount - calculatedTotalAmount: $calculatedTotalAmount");
    log("calculateTotalWithDiscount - totalPrice: $totalPrice");
    log("calculateTotalWithDiscount - totalPrice.toFixed(2): ${totalPrice.toStringAsFixed(2)}");
    log("calculateTotalWithDiscount - Backend will calculate: (${withTaxAmountStr} - $couponDiscountAmount) = ${(withTaxAmount - couponDiscountAmount).toStringAsFixed(2)}");

    update([
      Constant.idProgressView,
      Constant.idGetCoupon,
      Constant.idApplyCoupon
    ]);
  }

  void resetCoupon() {
    applyCoupon = -1;
    selectedCouponId = null;
    manualCouponCode = null;
    couponCodeController.clear();
    couponDiscountAmount = 0.0;
    calculateTotalWithDiscount();
    update([Constant.idGetCoupon, Constant.idApplyCoupon]);
  }

  confirmDialogButton(BuildContext context) async {
    String userId = Constant.storage.read<String>('userId') ?? "";

    if (checkValue) {
      Get.back();

      if (selectedPayment == "wallet") {
        log("it's wallet ");

        // Recalculate amount with discount before creating booking
        calculateTotalWithDiscount();

        // Ensure withoutTax is sent as double with 2 decimal places to match backend expectation
        double withoutTaxValue =
            double.parse(withOutTaxRupee.toStringAsFixed(2));

        // Ensure amount is properly formatted to 2 decimal places to match backend expectation
        double finalAmount = double.parse(totalPrice.toStringAsFixed(2));

        await onCreateBookingApiCall(
          userId: Constant.storage.read<String>('userId') ?? "",
          expertId: Constant.storage.read<String>('expertDetail') != null
              ? Constant.storage.read<String>('expertDetail').toString()
              : Constant.storage.read<String>('expertId').toString(),
          serviceId: serviceId.join(","),
          salonId: salonId.toString(),
          date: formattedDate.toString(),
          time: slotsString.toString(),
          amount:
              finalAmount, // Use properly formatted amount with coupon discount
          withoutTax: withoutTaxValue, // Send as double with 2 decimal places
          paymentType: "",
          atPlace: selectedVenue == "At Salon" ? 1 : 2,
          address: searchEditingController.text,
        );

        if (createBookingCategory?.status == true) {
          finalTaxRupee = 0.0;
          withOutTaxRupee = 0.0;
          totalPrice = 0.0;
          resetCoupon();

          for (var i = 0;
              i <
                  (categoryDetailController
                          .getServiceCategory?.services?.length ??
                      0);
              i++) {
            categoryDetailController.onCheckBoxClick(false, i);
          }

          for (var i = 0;
              i <
                  (homeScreenController
                          .getAllServiceCategory?.services?.length ??
                      0);
              i++) {
            homeScreenController.onServiceCheckBoxClick(false, i);
          }

          for (var i = 0;
              i <
                  (homeScreenController
                          .getExpertCategory?.data?.services?.length ??
                      0);
              i++) {
            homeScreenController.onCheckBoxClick(false, i);
          }

          for (var i = 0;
              i <
                  (branchDetailController
                          .getSalonDetailCategory?.salon?.serviceIds?.length ??
                      0);
              i++) {
            branchDetailController.onCheckBoxClick(false, i);
          }

          homeScreenController.withOutTaxRupee = 0.0;
          homeScreenController.totalPrice = 0.0;
          homeScreenController.finalTaxRupee = 0.0;
          homeScreenController.totalMinute = 0;
          homeScreenController.checkItem.clear();
          homeScreenController.serviceId.clear();
          homeScreenController.serviceName.clear();

          homeScreenController.withOutTaxRupeeExpert = 0.0;
          homeScreenController.totalPriceExpert = 0.0;
          homeScreenController.finalTaxRupeeExpert = 0.0;
          homeScreenController.totalMinuteExpert = 0;
          homeScreenController.checkItemExpert.clear();
          homeScreenController.serviceIdExpert.clear();
          homeScreenController.serviceNameExpert.clear();

          searchScreenController.totalMinute = 0;
          searchScreenController.checkItem.clear();
          searchScreenController.serviceId.clear();
          searchScreenController.serviceName.clear();

          categoryDetailController.totalMinute = 0;
          categoryDetailController.checkItem.clear();
          categoryDetailController.serviceId.clear();
          categoryDetailController.serviceName.clear();

          branchDetailController.withOutTaxRupee = 0.0;
          branchDetailController.totalPrice = 0.0;
          branchDetailController.finalTaxRupee = 0.0;
          branchDetailController.totalMinute = 0;
          branchDetailController.checkItem.clear();
          branchDetailController.serviceId.clear();

          selectBranchController.selectBranch = -1;
          Constant.storage.remove("expertDetail");
          selectedExpertDataList.clear();

          log("withOutTaxRupee :: home ${homeScreenController.withOutTaxRupee} :: branch ${branchDetailController.withOutTaxRupee} ::  homeExpert ${homeScreenController.withOutTaxRupeeExpert}");
          log("totalPrice :: home ${homeScreenController.totalPrice} :: branch ${branchDetailController.totalPrice} ::  homeExpert ${homeScreenController.totalPriceExpert}");
          log("finalTaxRupee :: home ${homeScreenController.finalTaxRupee} :: branch ${branchDetailController.finalTaxRupee} ::  homeExpert ${homeScreenController.finalTaxRupeeExpert}");
          log("totalMinute :: home ${homeScreenController.totalMinute} :: category ${categoryDetailController.totalMinute} :: branch ${branchDetailController.totalMinute} :: search ${searchScreenController.totalMinute} ");
          log("checkItem :: home ${homeScreenController.checkItem} :: category ${categoryDetailController.checkItem} :: branch ${branchDetailController.checkItem} :: search ${searchScreenController.checkItem} ");
          log("serviceId :: home ${homeScreenController.serviceId} :: category ${categoryDetailController.serviceId} :: branch ${branchDetailController.serviceId} :: search ${searchScreenController.serviceId} ");

          Get.delete<CategoryDetailController>();
          Get.delete<BranchDetailController>();
          Get.delete<SelectBranchController>();
          Get.delete<ViewAllCategoryController>();
          Get.delete<ExpertDetailController>();

          Get.offAndToNamed(AppRoutes.bottom);
          Get.dialog(
            barrierColor: AppColors.blackColor.withOpacity(0.8),
            Dialog(
              backgroundColor: AppColors.transparent,
              child: SuccessDialog(
                showFirstBookingCashback:
                    createBookingCategory?.firstBookingCashback == true,
                bookingStatus: createBookingCategory?.data?.status,
              ),
            ),
          );
        } else {
          Utils.showToast(Get.context!, createBookingCategory?.message ?? "");
        }
      } else {
        // For non-wallet payments (Stripe, Cash After Service)
        log("it's ${selectedPayment} payment");

        if (selectedPayment == "Stripe" || selectedPayment == "MTN MoMo") {
          // For Stripe or MTN MoMo, collect booking data and navigate to payment screen
          Map<String, dynamic> bookingData = {
            'isWalletAdd': false, // This is a direct service payment
            'totalAmount': totalPrice.toString(),
            'isCreateOrder': true,
            'selectedPayment': selectedPayment,
            'serviceId': serviceId.join(","),
            'expertId': Constant.storage.read<String>('expertDetail') != null
                ? Constant.storage.read<String>('expertDetail').toString()
                : Constant.storage.read<String>('expertId').toString(),
            'salonId': salonId.toString(),
            'salonName': salonName ?? getSalonDetailCategory?.salon?.name ?? "",
            'salonAcceptsStripe': salonAcceptsStripe(),
            'date': formattedDate.toString(),
            'time': slotsString.toString(),
            'amount': totalPrice,
            'withoutTax': double.parse(withOutTaxRupee
                .toStringAsFixed(2)), // Send as double with 2 decimal places
            'atPlace': selectedVenue == "At Salon" ? 1 : 2,
            'address': searchEditingController.text,
            'totalMinute': totalMinute,
            'finalTaxRupee': finalTaxRupee,
            // Pass coupon data
            'selectedCouponId': selectedCouponId,
            'manualCouponCode': manualCouponCode,
            'couponDiscountAmount': couponDiscountAmount,
            'withOutTaxRupee': withOutTaxRupee,
            'tax': tax,
          };

          log("Navigating to payment screen with booking data: $bookingData");

          // Navigate to payment screen with all booking data as secure arguments
          Get.toNamed(AppRoutes.payment, arguments: [
            false, // isWalletAdd
            totalPrice.toString(), // totalAmount
            true, // isCreateOrder
            selectedPayment, // selectedPayment
            bookingData, // Additional booking data
          ]);
        } else if (selectedPayment == "cashAfterService") {
          // FIX Issue 4: Recalculate total with discount before navigating
          // This ensures the correct amount (with coupon discount) is passed to payment screen
          calculateTotalWithDiscount();

          // CRITICAL FIX: Ensure coupon ID is found BEFORE navigating to payment screen
          // If discount is applied, we MUST have a coupon ID, otherwise booking will fail
          if (couponDiscountAmount > 0) {
            // Try to find coupon ID if missing
            if (selectedCouponId == null || selectedCouponId!.isEmpty) {
              log("Cash Service - ⚠️ CRITICAL: Discount applied (${couponDiscountAmount}) but coupon ID missing!");
              log("Cash Service - Attempting to find coupon ID before navigation...");

              // First, try to find in existing coupon list
              if (manualCouponCode != null && getCouponModel?.data != null) {
                for (var coupon in getCouponModel!.data!) {
                  if (coupon.code?.toUpperCase() ==
                      manualCouponCode!.toUpperCase()) {
                    selectedCouponId = coupon.id;
                    log("Cash Service - ✅ Found coupon ID in existing list: $selectedCouponId");
                    break;
                  }
                }
              }

              // If still not found, fetch coupon list
              if ((selectedCouponId == null || selectedCouponId!.isEmpty) &&
                  withOutTaxRupee > 0) {
                log("Cash Service - Coupon ID not found in list, fetching coupons...");
                String userId = Constant.storage.read<String>('userId') ?? "";
                if (userId.isNotEmpty) {
                  await getCouponApiCall(
                    userId: userId,
                    type: "2",
                    amount: withOutTaxRupee.toInt().toString(),
                  );

                  // Try finding again after fetch
                  if (manualCouponCode != null &&
                      getCouponModel?.data != null) {
                    for (var coupon in getCouponModel!.data!) {
                      if (coupon.code?.toUpperCase() ==
                          manualCouponCode!.toUpperCase()) {
                        selectedCouponId = coupon.id;
                        log("Cash Service - ✅ Found coupon ID after fetch: $selectedCouponId");
                        break;
                      }
                    }
                  }
                }
              }

              // CRITICAL: If still not found, prevent navigation to avoid "book failed"
              if (selectedCouponId == null || selectedCouponId!.isEmpty) {
                log("Cash Service - ❌ ERROR: Cannot proceed - discount applied but coupon ID not found!");
                log("Cash Service - ❌ Navigating to payment screen will cause 'book failed' error");
                log("Cash Service - ❌ Resetting coupon to prevent booking failure...");

                // Reset coupon and recalculate
                resetCoupon();
                calculateTotalWithDiscount();

                // Show error to user
                Utils.showToast(Get.context!,
                    "Coupon validation failed. The coupon may have expired or is no longer valid. Please remove it and try again.");

                // Don't navigate - prevent booking failure
                return;
              }
            }

            log("Cash Service - ✅ Coupon ID validated before navigation: $selectedCouponId");
          }

          // For Cash After Service, navigate to payment screen to show confirmation
          Map<String, dynamic> bookingData = {
            'isWalletAdd': false,
            'totalAmount': totalPrice
                .toString(), // Use recalculated totalPrice with discount
            'isCreateOrder': true,
            'selectedPayment': selectedPayment,
            'serviceId': serviceId.join(","),
            'expertId': Constant.storage.read<String>('expertDetail') != null
                ? Constant.storage.read<String>('expertDetail').toString()
                : Constant.storage.read<String>('expertId').toString(),
            'salonId': salonId.toString(),
            'salonName': salonName ?? getSalonDetailCategory?.salon?.name ?? "",
            'salonAcceptsStripe': salonAcceptsStripe(),
            'date': formattedDate.toString(),
            'time': slotsString.toString(),
            'amount': totalPrice, // Use recalculated totalPrice with discount
            'withoutTax': double.parse(withOutTaxRupee.toStringAsFixed(2)),
            'atPlace': selectedVenue == "At Salon" ? 1 : 2,
            'address': searchEditingController.text,
            'totalMinute': totalMinute,
            'finalTaxRupee': finalTaxRupee,
            // Pass coupon data - CRITICAL: Ensure coupon ID is included if discount is applied
            'selectedCouponId': selectedCouponId,
            'manualCouponCode': manualCouponCode,
            'couponDiscountAmount': couponDiscountAmount,
            'withOutTaxRupee': withOutTaxRupee,
            'tax': tax,
          };

          log("Cash Service - Navigating to payment screen:");
          log("  - totalPrice (with discount): $totalPrice");
          log("  - couponDiscountAmount: $couponDiscountAmount");
          log("  - selectedCouponId: $selectedCouponId");
          log("  - manualCouponCode: $manualCouponCode");
          log("  - bookingData: $bookingData");

          // Navigate to payment screen
          Get.toNamed(AppRoutes.payment, arguments: [
            false, // isWalletAdd
            totalPrice.toString(), // totalAmount
            true, // isCreateOrder
            selectedPayment, // selectedPayment
            bookingData, // Additional booking data
          ]);
        }
      }
    } else {
      Utils.showToast(context, createBookingCategory?.message.toString() ?? "");
    }
  }
}
