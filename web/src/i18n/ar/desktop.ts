/** The Windows app: first start, sharing on the network, backups, and its e-invoice settings. */
export const desktop: Record<string, string> = {
  "Welcome to VIOCHEM": "مرحبًا بك في VIOCHEM",
  "Create the first admin. You can add everyone else afterwards, under Users.": "أنشئ أول مدير للنظام. يمكنك إضافة باقي المستخدمين بعد ذلك من صفحة المستخدمين.",
  "Password again": "تأكيد كلمة المرور",
  "Create admin and start": "إنشاء المدير والبدء",
  "Sign in instead. This computer already has users.": "سجّل الدخول بدلًا من ذلك. هذا الجهاز به مستخدمون بالفعل.",
  "The two passwords aren't the same.": "كلمتا المرور غير متطابقتين.",
  "Sharing and backups": "المشاركة والنسخ الاحتياطي",
  "VIOCHEM runs on this computer and keeps its data here": "يعمل VIOCHEM على هذا الجهاز ويحفظ بياناته عليه",
  "Open it on other devices": "افتحه من أجهزة أخرى",
  "Any computer or phone on the same Wi-Fi as this computer can open VIOCHEM in its browser, at:": "أي كمبيوتر أو موبايل على نفس شبكة الواي فاي مع هذا الجهاز يمكنه فتح VIOCHEM من المتصفح على العنوان:",
  "Type http://, not https://. The name works on any router, but some Android phones and guest Wi-Fi networks don't look it up: then scan the code or use the address below.":
    "اكتب http:// وليس https://. الاسم يعمل مع أي راوتر، لكن بعض موبايلات أندرويد وشبكات الواي فاي للضيوف لا تتعرف عليه: عندها امسح الكود أو استخدم العنوان بالأسفل.",
  "Scan with the phone's camera to open VIOCHEM on this Wi-Fi.": "امسح الكود بكاميرا الموبايل لفتح VIOCHEM على هذه الشبكة.",
  "This computer's address on this Wi-Fi (it changes with the router):": "عنوان هذا الجهاز على هذه الشبكة (يتغير مع الراوتر):",
  "This computer must be on, with VIOCHEM open. Everyone signs in with their own user and sees the same data.":
    "يجب أن يكون هذا الجهاز يعمل وبرنامج VIOCHEM مفتوحًا. كل شخص يدخل بمستخدمه ويرى نفس البيانات.",
  Backups: "النسخ الاحتياطية",
  "Back up now": "نسخ احتياطي الآن",
  "Backed up.": "تم النسخ الاحتياطي.",
  "A full copy is saved on this computer once a day, and before every update. Turn on the off-site copy below so a copy also survives if this computer doesn't.":
    "تُحفظ نسخة كاملة على هذا الجهاز مرة يوميًا وقبل كل تحديث. فعّل النسخة خارج الجهاز بالأسفل حتى تبقى نسخة لو تعطل هذا الجهاز.",
  "Backup folder": "مجلد النسخ الاحتياطي",
  "Backups to keep": "عدد النسخ المحفوظة",
  "Keep between 1 and 365 backups.": "احتفظ بعدد بين 1 و 365 نسخة.",
  "To restore a backup, use Restore from backup in the File menu of the app on this computer.": "لاسترجاع نسخة، استخدم «استرجاع من نسخة احتياطية» من قائمة File في البرنامج على هذا الجهاز.",
  Backup: "النسخة",
  Saved: "وقت الحفظ",
  Size: "الحجم",
  "No backups yet.": "لا توجد نسخ احتياطية بعد.",
  "E-seal on the computer VIOCHEM is installed on": "الختم الإلكتروني على الجهاز المثبّت عليه VIOCHEM",
  "Client ID": "معرّف العميل (Client ID)",
  "Client secret": "الرمز السري (Client secret)",
  "Leave empty to keep the saved one": "اتركه فارغًا للإبقاء على المحفوظ",
  "From the ETA portal, under ERP system registration": "من بوابة مصلحة الضرائب، في تسجيل نظام ERP",
  "Save connection": "حفظ بيانات الاتصال",
  "Plug the e-seal USB token into this computer, and install its driver from its supplier (Egypt Trust or MCDR) if it isn't already.":
    "ركّب فلاشة الختم الإلكتروني في هذا الجهاز، وثبّت تعريفها من الجهة المصدرة (Egypt Trust أو MCDR) إن لم يكن مثبتًا.",
  "In the app's E-invoice menu, choose Start e-seal signer, and enter the token's PIN when Windows asks.":
    "من قائمة E-invoice في البرنامج اختر Start e-seal signer، وأدخل الرقم السري للفلاشة عندما يطلبه ويندوز.",
  "Invoices sent from any device on the network are then signed here. The app starts the signer again each time it opens.":
    "بعد ذلك تُوقّع هنا الفواتير المرسلة من أي جهاز على الشبكة. يشغّل البرنامج برنامج التوقيع تلقائيًا كل مرة يُفتح.",
  "The ETA client ID and secret aren't set. Enter them under Settings, E-invoice.": "لم يتم ضبط معرّف العميل والرمز السري. أدخلهما من الإعدادات، الفاتورة الإلكترونية.",
  "The e-seal signer isn't running. Plug in the USB token, then choose Start e-seal signer in the app's E-invoice menu.":
    "برنامج التوقيع غير مشغّل. ركّب فلاشة الختم ثم اختر Start e-seal signer من قائمة E-invoice في البرنامج.",
  "Couldn't reach the signing service at ETA_SIGNER_URL.": "تعذّر الاتصال بخدمة التوقيع على ETA_SIGNER_URL.",
  "Clear all data": "مسح كل البيانات",
  "Start again with an empty system": "ابدأ من جديد بنظام فارغ",
  "This deletes every product, customer, supplier, invoice, quotation, credit note, shipment, purchase order, payment, cheque, expense, bank and cash account, and all stock. Numbering starts again from 1.":
    "سيتم حذف كل الأصناف والعملاء والموردين والفواتير وعروض الأسعار والإشعارات الدائنة والشحنات وأوامر الشراء والمدفوعات والشيكات والمصروفات وحسابات البنوك والخزائن وكل المخزون. ويبدأ الترقيم من 1 من جديد.",
  "Users, e-invoice settings and the chart of accounts are kept.": "يتم الاحتفاظ بالمستخدمين وإعدادات الفاتورة الإلكترونية ودليل الحسابات.",
  "Now: {items} products, {customers} customers, {suppliers} suppliers, {invoices} invoices, {shipments} shipments.":
    "حاليًا: {items} صنف، {customers} عميل، {suppliers} مورد، {invoices} فاتورة، {shipments} شحنة.",
  "A backup is saved first, so it can be undone with Restore from backup in the File menu.": "تُحفظ نسخة احتياطية أولًا، ويمكن التراجع باختيار Restore from backup من قائمة File.",
  "This can't be undone.": "لا يمكن التراجع عن ذلك.",
  "Your password": "كلمة المرور الخاصة بك",
  "That password isn't right.": "كلمة المرور غير صحيحة.",
  "All data is cleared.": "تم مسح كل البيانات.",
  "Delete all data? This removes every product, customer, invoice and record.": "حذف كل البيانات؟ سيتم حذف كل الأصناف والعملاء والفواتير وكل السجلات.",
  // Off-site copy to Google Drive or OneDrive
  "Off-site copy": "نسخة خارج الجهاز",
  "Copy now": "انسخ الآن",
  "Each daily backup is also copied into a Google Drive or OneDrive folder on this computer. The Drive or OneDrive app uploads it, so a copy is safe even if this computer is lost, stolen or broken. The last 14 days and one backup a month for a year are kept there.":
    "تُنسخ كل نسخة احتياطية يومية أيضًا إلى مجلد Google Drive أو OneDrive على هذا الجهاز. برنامج Drive أو OneDrive يرفعها على الإنترنت، فتبقى نسخة آمنة حتى لو ضاع هذا الجهاز أو سُرق أو تعطل. يُحتفظ هناك بآخر ١٤ يومًا ونسخة واحدة لكل شهر لمدة سنة.",
  "Off. All backups are only on this computer.": "متوقفة. كل النسخ الاحتياطية موجودة على هذا الجهاز فقط.",
  "Last off-site copy: {when}": "آخر نسخة خارج الجهاز: {when}",
  "No off-site copy made yet.": "لم تُعمل نسخة خارج الجهاز بعد.",
  "The last try failed: {error}": "فشلت آخر محاولة: {error}",
  "Off-site folder": "مجلد النسخة الخارجية",
  "Found on this computer: {folders}": "موجود على هذا الجهاز: {folders}",
  "No Google Drive or OneDrive found on this computer. Install one and sign in, then come back here.": "لم يُعثر على Google Drive أو OneDrive على هذا الجهاز. ثبّت أحدهما وسجّل الدخول ثم ارجع هنا.",
  "Turn on": "تشغيل",
  "To turn it off, empty the folder box and save. To restore on a new computer, install VIOCHEM, sign in to the same Google Drive or OneDrive, and use Restore from backup in the File menu.":
    "لإيقافها، امسح خانة المجلد واحفظ. للاسترجاع على جهاز جديد: ثبّت VIOCHEM، وسجّل الدخول لنفس حساب Google Drive أو OneDrive، ثم استخدم \"استرجاع من نسخة احتياطية\" من قائمة File.",
  "Off-site copies are off.": "تم إيقاف النسخ خارج الجهاز.",
  "Copied the newest backup to the off-site folder.": "تم نسخ أحدث نسخة احتياطية إلى المجلد الخارجي.",
  "The folder {folder} can't be found. Check that Google Drive or OneDrive is running and signed in.": "المجلد {folder} غير موجود. تأكد أن Google Drive أو OneDrive يعمل ومسجّل الدخول.",
  "Couldn't copy the backup into {folder} ({code}).": "تعذّر نسخ النسخة الاحتياطية إلى {folder} ({code}).",
  "The copy came out a different size from the backup.": "النسخة خرجت بحجم مختلف عن النسخة الاحتياطية.",
  "Last off-site backup: {when}": "آخر نسخة احتياطية خارج الجهاز: {when}",
  "Backups are only on this computer": "النسخ الاحتياطية موجودة على هذا الجهاز فقط",
  "No off-site backup since {when}": "لا توجد نسخة خارج الجهاز منذ {when}",
  "No off-site backup made yet": "لم تُعمل نسخة خارج الجهاز بعد",
  "If this computer is lost or broken, the data goes with it. Set up a Google Drive or OneDrive copy.": "لو ضاع هذا الجهاز أو تعطل تضيع البيانات معه. فعّل نسخة على Google Drive أو OneDrive.",
  "Fix it": "إصلاح",
  // Passwords: changing your own, an admin resetting one, and the main computer's reset for admins.
  "Change password": "تغيير كلمة المرور",
  "Current password": "كلمة المرور الحالية",
  "New password": "كلمة المرور الجديدة",
  "Your password is changed.": "تم تغيير كلمة المرور.",
  "Your current password isn't right.": "كلمة المرور الحالية غير صحيحة.",
  "Reset password": "إعادة تعيين كلمة المرور",
  "Set password": "حفظ كلمة المرور",
  "Password changed. Tell them the new one.": "تم تغيير كلمة المرور. أبلغه بكلمة المرور الجديدة.",
  "Change your own password under Change password.": "غيّر كلمة مرورك من «تغيير كلمة المرور».",
  "Reset an admin's password": "إعادة تعيين كلمة مرور المسؤول",
  "Set password and sign in": "حفظ كلمة المرور والدخول",
  "This page only opens from the main computer. In the VIOCHEM app there, open File, then Reset an admin's password.":
    "هذه الصفحة تُفتح من الجهاز الرئيسي فقط. افتح برنامج VIOCHEM عليه، ثم قائمة «File»، ثم «Reset an admin's password»",
  "This reset link has run out. Open it again from the File menu of VIOCHEM on the main computer.":
    "انتهت صلاحية رابط إعادة التعيين. افتحه مرة أخرى من قائمة File في برنامج VIOCHEM على الجهاز الرئيسي.",
  "Choose an admin.": "اختر المسؤول.",
  "Forgot your password?": "نسيت كلمة المرور؟",
  "Ask an admin to set a new one for you, under Users.": "اطلب من المسؤول تعيين كلمة مرور جديدة لك من صفحة المستخدمين.",
  "If you are the only admin: on the main computer, in the VIOCHEM app, open File, then Reset an admin's password.":
    "لو كنت المسؤول الوحيد: على الجهاز الرئيسي، افتح برنامج VIOCHEM، ثم قائمة «File»، ثم «Reset an admin's password»",

  // Online (Railway)
  "VIOCHEM runs online and keeps its data on the server": "يعمل VIOCHEM أونلاين ويحفظ بياناته على السيرفر",
  "Open it anywhere": "افتحه من أي مكان",
  "Any computer or phone with internet can open VIOCHEM in its browser, at:": "أي كمبيوتر أو موبايل متصل بالإنترنت يمكنه فتح VIOCHEM من المتصفح على العنوان:",
  "Scan with the phone's camera to open VIOCHEM.": "امسح الكود بكاميرا الموبايل لفتح VIOCHEM.",
  "Everyone signs in with their own user and sees the same data. This copy is separate from the Windows app: enter each thing in one of them only.":
    "كل شخص يدخل بمستخدمه ويرى نفس البيانات. هذه النسخة منفصلة عن برنامج الويندوز: سجّل كل عملية في واحدة منهما فقط.",
  "A full copy is saved on the server once a day, and before every update or restore. The off-site copy below keeps one outside Railway too, and any backup can be downloaded.":
    "تُحفظ نسخة كاملة على السيرفر مرة يوميًا، وقبل كل تحديث أو استرجاع. والنسخة الخارجية بالأسفل تحفظ نسخة خارج Railway أيضًا، ويمكن تنزيل أي نسخة.",
  "Restore from backup": "استرجاع من نسخة احتياطية",
  "A .db backup from the Windows app or from this page, up to 15 MB. All data here is replaced by the backup's; a copy of it as it is now is saved first.":
    "ملف نسخة احتياطية .db من برنامج الويندوز أو من هذه الصفحة، حتى 15 ميجا. كل البيانات هنا تُستبدل ببيانات النسخة، وتُحفظ نسخة من الوضع الحالي أولًا.",
  Restore: "استرجاع",
  "Replace all data here with this backup?": "استبدال كل البيانات هنا بهذه النسخة؟",
  Download: "تنزيل",
  "Choose a backup file.": "اختر ملف النسخة الاحتياطية.",
  "This file isn't a VIOCHEM backup. Choose a .db file from the backups folder.": "هذا الملف ليس نسخة احتياطية من VIOCHEM. اختر ملف .db من مجلد النسخ الاحتياطية.",
  "Restoring. VIOCHEM restarts with the backup's data: wait a minute, then sign in again with a user from the backup.":
    "جارٍ الاسترجاع. سيُعاد تشغيل VIOCHEM ببيانات النسخة: انتظر دقيقة، ثم سجّل الدخول بمستخدم من النسخة.",
  "A backup is saved first, so it can be undone under Settings, Sharing and backups.": "تُحفظ نسخة احتياطية أولًا، ويمكن التراجع من الإعدادات، المشاركة والنسخ الاحتياطي.",
  "If the server loses its disk, the data goes with it. Check the backup bucket settings in Railway.": "لو فقد السيرفر القرص تضيع البيانات معه. راجع إعدادات حاوية النسخ الاحتياطية في Railway.",
  "Each daily backup is also uploaded to a storage bucket outside Railway (Cloudflare R2 or any S3-compatible storage), so a copy is safe even if Railway loses this server's disk. The last 14 days and one backup a month for a year are kept there.":
    "تُرفع كل نسخة احتياطية يومية أيضًا إلى حاوية تخزين خارج Railway (Cloudflare R2 أو أي تخزين متوافق مع S3)، فتبقى نسخة آمنة حتى لو فقد Railway قرص هذا السيرفر. يُحتفظ هناك بآخر ١٤ يومًا ونسخة واحدة لكل شهر لمدة سنة.",
  "Off. To turn it on, add BACKUP_S3_ENDPOINT, BACKUP_S3_BUCKET, BACKUP_S3_ACCESS_KEY_ID and BACKUP_S3_SECRET_ACCESS_KEY to the service's variables in Railway.":
    "متوقفة. لتشغيلها أضف BACKUP_S3_ENDPOINT و BACKUP_S3_BUCKET و BACKUP_S3_ACCESS_KEY_ID و BACKUP_S3_SECRET_ACCESS_KEY إلى متغيرات الخدمة في Railway.",
  "Bucket: {bucket}": "الحاوية: {bucket}",
  "The backup bucket isn't set up.": "حاوية النسخ الاحتياطية غير مُعدّة.",
};
