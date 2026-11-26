# Local Acceptance

Run from the repository root in Windows PowerShell:

```powershell
npm run local:acceptance
```

The runner applies all 30 migrations to Wrangler's local D1 under `.wrangler/local-acceptance`, seeds a supermarket, builds Pages output, starts `wrangler pages dev` with the real Functions, and waits for `/api/health` to report `ready`. It strips Cloudflare API credentials from child processes and never uses `--remote`.

The runner prints the selected URL, any same-Wi-Fi LAN URLs, and these local-only PINs:

- Owner: `654321`
- Manager: `789012`
- Cashier: `123456`

Use the owner or manager PIN for back-office controls. Cashier sign-in should land on the POS. Test order creation, quantities, discounts and manager override, payment, receipts, held carts, register close, and cashier switching. Verify the supermarket catalog does not show cafe products or cafe navigation.

To reset only the local acceptance database and reseed it:

```powershell
npm run local:acceptance -- --reset
```

For phone testing, use a printed LAN URL on the same Wi-Fi for layout and touch checks. Camera scanning requires a secure context; in a second terminal run `cloudflared tunnel --url http://localhost:8788` and open its HTTPS URL on the phone. If the runner chose another port, substitute the printed port. Stop the app with Ctrl+C.

## English Checklist

1. Open the printed local URL and confirm `/api/health` is ready.
2. Sign in as owner, manager, and cashier; confirm the cashier opens at POS.
3. Switch the app between English and Arabic and verify layout direction and labels.
4. At 360px and 1280px, scan/tap products, change quantities, park and recall a cart, and complete payment.
5. Test manager approval for an over-limit discount, then print or download a receipt.
6. Close the register and confirm the blind count stays hidden until confirmed.
7. Test a stock count and verify supermarket categories and stock labels.
8. Check the browser console for errors and capture screenshots in EN/AR at 360px/1280px.
9. After manual acceptance, report `LOCALHOST PASSED`; do not deploy before that checkpoint.

## قائمة التحقق بالعربية

1. افتح الرابط المحلي المطبوع وتأكد من أن `/api/health` يعرض حالة الجاهزية.
2. سجّل الدخول كمالك ومدير وكاشير، وتأكد من فتح شاشة نقطة البيع للكاشير.
3. بدّل اللغة بين العربية والإنجليزية وتحقق من اتجاه التخطيط والعناوين.
4. على عرضي 360 و1280 بكسل، امسح المنتجات أو اخترها، وعدّل الكميات، واحفظ طلباً مؤقتاً ثم استعده وأكمل الدفع.
5. اختبر موافقة المدير على خصم يتجاوز الحد، ثم اطبع الإيصال أو نزّله.
6. أغلق الوردية وتأكد من إخفاء العدّ الأعمى حتى تأكيده.
7. اختبر جرد المخزون وتحقق من فئات السوبرماركت وملصقات المخزون.
8. افحص أخطاء وحدة تحكم المتصفح والتقط صوراً للشاشتين بالعربية والإنجليزية عند 360 و1280 بكسل.
9. بعد القبول اليدوي، أرسل `LOCALHOST PASSED`؛ لا تنفّذ النشر قبل هذه الخطوة.