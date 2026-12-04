import 'package:api_response/api_response.dart';
import 'package:auto_route/auto_route.dart';
import 'package:flutter/cupertino.dart';
import 'package:flutter/material.dart';
import 'package:ionicons/ionicons.dart';
import 'package:ridy/config/locator/locator.dart';
import 'package:ridy/core/blocs/home.bloc.dart';
import 'package:ridy/core/extensions/extensions.dart';
import 'package:flutter_common/core/presentation/buttons/app_primary_button.dart';
import 'package:flutter_common/core/presentation/responsive_dialog/app_responsive_dialog.dart';
import 'package:ridy/core/graphql/documents/calculate_fare.graphql.dart';
import 'package:ridy/core/graphql/schema.gql.dart';
import 'package:ridy/core/repositories/order_repository.dart';
import 'package:flutter_common/core/entities/payment_method_union.dart';
import 'package:flutter_common/core/enums/payment_mode.dart';

import 'coupon_applied_dialog.dart';

class EnterCouponDialog extends StatefulWidget {
  final Input$CalculateFareInput calculateFareArgs;
  final String? initialCode;
  final String? Function(String code)? notApplicableMessage;

  const EnterCouponDialog({
    super.key,
    required this.calculateFareArgs,
    this.initialCode,
    this.notApplicableMessage,
  });

  @override
  State<EnterCouponDialog> createState() => _EnterCouponDialogState();
}

class _EnterCouponDialogState extends State<EnterCouponDialog> {
  String? couponCode;
  String? errorText;
  bool isLoading = false;
  late final TextEditingController _codeController;

  @override
  void initState() {
    super.initState();
    final initial = widget.initialCode?.trim();
    _codeController = TextEditingController(text: initial);
    if (initial != null && initial.isNotEmpty) couponCode = initial;
  }

  @override
  void dispose() {
    _codeController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AnimatedPadding(
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      duration: const Duration(milliseconds: 150),
      curve: Curves.decelerate,
      child: AppResponsiveDialog(
      header: (
        Ionicons.ticket,
        context.translate.enterCoupon,
        context.translate.enterCouponDescription,
      ),
      primaryButton: AppPrimaryButton(
        isDisabled: couponCode == null || couponCode!.isEmpty || isLoading,
        child: Text(
          context.translate.apply,
        ),
        onPressed: () async {
          setState(() => isLoading = true);
          final calculateFareResponse =
              await locator<OrderRepository>().calculateFare(
            args: widget.calculateFareArgs.copyWith(
              couponCode: couponCode,
            ),
          );

          switch (calculateFareResponse) {
            case ApiResponseLoaded<Query$CalculateFare>(:final data):
              final homeBloc = locator<HomeBloc>();
              dynamic appliedFare;
              final currentSelectedService = homeBloc.state.selectedService;
              if (currentSelectedService != null) {
                for (final category in data.getFares.services) {
                  for (final service in category.services) {
                    if (service.id == currentSelectedService.id) {
                      if (service.costAfterCoupon == null) {
                        setState(() {
                          errorText = widget.notApplicableMessage
                                  ?.call(couponCode ?? '') ??
                              'Coupon is not applicable for this ride amount.';                          isLoading = false;
                        });
                        return;
                      }
                      homeBloc.add(
                        HomeEvent.onServiceSelected(service: service, value: true),
                      );
                      appliedFare = service;
                    }
                  }
                }
              }
              homeBloc.add(
                HomeEvent.onCouponCodeChanged(couponCode: couponCode!),
              );
              // Amounts for display only, using the same formula as the total row.
              String? savedText;
              String? oldText;
              String? newText;
              if (appliedFare != null) {
                double number(dynamic v) => ((v ?? 0) as num).toDouble();
                String money(double v) => '\u20B9${v.toStringAsFixed(2)}';

                final paymentMode = homeBloc.state.selectedPaymentMethod?.paymentMode;
                final isOnlinePayment = paymentMode == PaymentMode.paymentGateway ||
                    paymentMode == PaymentMode.savedPaymentMethod;
                final cost = number(appliedFare.cost);
                final costAfterCoupon = number(appliedFare.costAfterCoupon);
                final extras = cost * number(appliedFare.gstPercent) / 100 +
                    number(appliedFare.platformFee) +
                    (isOnlinePayment
                        ? cost * number(appliedFare.paymentGatewayFee) / 100
                        : 0.0);
                final saved = cost - costAfterCoupon;
                if (saved > 0) {
                  savedText = money(saved);
                  oldText = money(cost + extras);
                  newText = money(costAfterCoupon + extras);
                }
              }
              final appliedCode = couponCode;

              Navigator.of(context).pop(couponCode);
              showDialog(
                context: context,
                useSafeArea: false,
                builder: (context) {
                  return CouponAppliedDialog(
                    couponCode: appliedCode,
                    savedAmount: savedText,
                    oldAmount: oldText,
                    newAmount: newText,
                  );
                },
              );
            case ApiResponseError(:final message):
              setState(
                () {
                  errorText = message;
                  isLoading = false;
                },
              );
            case _:
          }
        },
      ),
      secondaryButton: CupertinoButton(
        child: Text(context.translate.cancel),
        onPressed: () {
          context.router.maybePop();
        },
      ),
      type: context.responsive(
        DialogType.bottomSheet,
        xl: DialogType.dialog,
      ),
      child: Column(
        children: [
          TextField(
            controller: _codeController,
            onChanged: (value) => setState(() => couponCode = value),
            decoration: InputDecoration(
              prefixIcon: const Icon(Ionicons.ticket),
              errorText: errorText,
              hintText: context.translate.enterCouponCode,
            ),
          )
        ],
      ),
      ),
    );
  }
}
