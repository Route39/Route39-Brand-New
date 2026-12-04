import 'package:auto_route/auto_route.dart';
import 'package:flutter/material.dart';
import 'package:ridy/core/extensions/extensions.dart';
import 'package:flutter_common/core/presentation/buttons/app_primary_button.dart';

class CouponAppliedDialog extends StatelessWidget {
  // All optional, so existing `CouponAppliedDialog()` calls still work.
  final String? savedAmount;
  final String? couponCode;
  final String? oldAmount;
  final String? newAmount;

  const CouponAppliedDialog({
    super.key,
    this.savedAmount,
    this.couponCode,
    this.oldAmount,
    this.newAmount,
  });

  static const _red = Color(0xFFBD1A1D);
  static const _navy = Color(0xFF151B2E);
  static const _grey = Color(0xFF5C6270);

  @override
  Widget build(BuildContext context) {
    return Dialog(
      backgroundColor: Colors.white,
      surfaceTintColor: Colors.transparent,
      insetPadding: const EdgeInsets.symmetric(horizontal: 24, vertical: 24),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(28)),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 342),
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(24, 12, 24, 20),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Align(
                alignment: Alignment.centerRight,
                child: IconButton(
                  style: IconButton.styleFrom(backgroundColor: const Color(0xFFF3F4F6)),
                  onPressed: () => context.router.maybePop(),
                  icon: const Icon(Icons.close, color: _navy),
                ),
              ),
              _buildIllustration(),
              const SizedBox(height: 16),
              Text(
                context.translate.couponApplied,
                textAlign: TextAlign.center,
                style: const TextStyle(fontSize: 18, color: _grey),
              ),
              if (savedAmount != null) ...[
                const SizedBox(height: 8),
                Text(
                  'You save $savedAmount',
                  textAlign: TextAlign.center,
                  style: const TextStyle(fontSize: 32, fontWeight: FontWeight.w800, color: _navy),
                ),
              ],
              const SizedBox(height: 8),
              Text(
                context.translate.couponAppliedDescription,
                textAlign: TextAlign.center,
                style: const TextStyle(fontSize: 14, color: _grey),
              ),
              if (couponCode != null) ...[
                const SizedBox(height: 12),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
                  decoration: BoxDecoration(
                    border: Border.all(color: _red, width: 1.5),
                    borderRadius: BorderRadius.circular(8),
                  ),
                  child: Text(
                    couponCode!,
                    style: const TextStyle(color: _red, fontWeight: FontWeight.w700, letterSpacing: 1),
                  ),
                ),
              ],
              if (oldAmount != null && newAmount != null) ...[
                const SizedBox(height: 12),
                Text.rich(
                  TextSpan(
                    children: [
                      TextSpan(
                        text: oldAmount,
                        style: const TextStyle(decoration: TextDecoration.lineThrough),
                      ),
                      TextSpan(
                        text: '  $newAmount',
                        style: const TextStyle(color: _navy, fontWeight: FontWeight.w700),
                      ),
                      const TextSpan(text: ' for this ride'),
                    ],
                  ),
                  textAlign: TextAlign.center,
                  style: const TextStyle(fontSize: 14, color: _grey),
                ),
              ],
              const SizedBox(height: 20),
              SizedBox(
                width: double.infinity,
                child: AppPrimaryButton(
                  color: PrimaryButtonColor.error,
                  onPressed: () {
                    context.router.maybePop();
                  },
                  child: const Text('Great!'),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildIllustration() {
    Widget dot(double size, Color color) => Container(
          width: size,
          height: size,
          decoration: BoxDecoration(color: color, shape: BoxShape.circle),
        );

    return TweenAnimationBuilder<double>(
      tween: Tween(begin: 0, end: 1),
      duration: const Duration(milliseconds: 1200),
      builder: (context, t, _) {
        final pin = const Interval(0.0, 0.8, curve: Curves.elasticOut).transform(t);
        final tick = const Interval(0.45, 0.85, curve: Curves.easeOutBack).transform(t);
        final burst = const Interval(0.3, 1.0, curve: Curves.easeOutBack).transform(t);

        // A dot that flies out from the centre to its final position.
        Widget flyingDot(double dx, double dy, double size, Color color) => Transform.translate(
              offset: Offset(dx * burst, dy * burst),
              child: Transform.scale(scale: burst, child: dot(size, color)),
            );

        return SizedBox(
          width: 150,
          height: 110,
          child: Stack(
            alignment: Alignment.center,
            children: [
              Transform.scale(scale: pin, child: dot(96, const Color(0xFFFFF0EE))),
              Transform.scale(
                scale: pin,
                child: const Icon(Icons.location_on, size: 82, color: _red),
              ),
              Positioned(
                top: 28,
                child: Transform.scale(
                  scale: tick,
                  child: const CircleAvatar(
                    radius: 15,
                    backgroundColor: _red,
                    child: Icon(Icons.check, size: 26, color: Colors.white),
                  ),
                ),
              ),
              flyingDot(-57, -25, 10, const Color(0xFFF5A623)),
              flyingDot(57, -31, 8, const Color(0xFF1E8A44)),
              flyingDot(55, 27, 12, const Color(0xFFF5A623)),
              flyingDot(-53, 25, 6, _red),
            ],
          ),
        );
      },
    );
  }
}