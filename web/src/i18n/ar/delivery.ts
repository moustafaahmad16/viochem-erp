/** Delivery notes (إذن تسليم), between the quotation and the invoice. */
export const delivery: Record<string, string> = {
  "Delivery note": "إذن تسليم",
  "Delivery notes": "أذون التسليم",
  "Make delivery note": "إنشاء إذن تسليم",
  "Make the delivery note for {number}?": "إنشاء إذن تسليم لعرض السعر {number}؟",
  "When the customer accepts, make the delivery note (إذن تسليم) for the goods going out. The invoice is then made from it and carries its number.":
    "عند موافقة العميل، أنشئ إذن التسليم للبضاعة الخارجة. ثم تُنشأ الفاتورة منه وتحمل رقمه.",
  "Invoice without a delivery note": "فاتورة بدون إذن تسليم",
  "Made from a quotation the customer accepted. The invoice is made from the delivery note and carries its number.":
    "يُنشأ من عرض سعر وافق عليه العميل. تُنشأ الفاتورة من إذن التسليم وتحمل رقمه.",
  "No delivery notes here.": "لا توجد أذون تسليم هنا.",
  "Not invoiced yet": "لم تصدر فاتورته بعد",
  Invoiced: "صدرت فاتورته",
  "Qty delivered": "الكمية المسلّمة",
  "On the quotation": "في عرض السعر",
  "If less went out than was quoted, change the quantity here. The invoice uses these quantities at the quotation's prices.":
    "إذا خرجت كمية أقل من المعروضة، عدّل الكمية هنا. تستخدم الفاتورة هذه الكميات بأسعار عرض السعر.",
  "Makes a draft invoice with these products and quantities at the quotation's prices, with this delivery note's number filled in.":
    "يُنشئ مسودة فاتورة بهذه المنتجات والكميات بأسعار عرض السعر، مع تعبئة رقم إذن التسليم.",
  "Make the invoice for {number}?": "إنشاء الفاتورة للإذن {number}؟",
  "Invoiced on": "صدرت فاتورته برقم",
  "Delivery date": "تاريخ التسليم",
  "Deliver to": "التسليم إلى",
  "Left empty, the customer's address is printed.": "إذا تُرك فارغًا، يُطبع عنوان العميل.",
  "Driver or carrier": "السائق أو الناقل",
  "Notes (printed on the delivery note)": "ملاحظات (تُطبع على إذن التسليم)",
  "Goods didn't go?": "لم تخرج البضاعة؟",
  "Cancelling keeps the note on record with its number, and puts the quotation back to confirmed so a new delivery note can be made.":
    "الإلغاء يحتفظ بالإذن في السجل برقمه، ويعيد عرض السعر إلى مؤكَّد حتى يمكن إنشاء إذن تسليم جديد.",
  "Cancel delivery note": "إلغاء إذن التسليم",
  "Filled in from the delivery note.": "مُعبّأ من إذن التسليم.",
  "Until invoiced": "حتى إصدار الفاتورة",
  "Cancelled. The quotation is confirmed again, so a new delivery note can be made from it.": "تم الإلغاء. عاد عرض السعر مؤكَّدًا، ويمكن إنشاء إذن تسليم جديد منه.",
  "Only delivery notes not yet invoiced can be changed.": "لا يمكن تعديل إلا أذون التسليم التي لم تصدر فاتورتها بعد.",
  "Only open or confirmed quotations can get a delivery note.": "لا يمكن إنشاء إذن تسليم إلا لعرض سعر مفتوح أو مؤكَّد.",
  "Add products to the quotation before making a delivery note.": "أضف منتجات إلى عرض السعر قبل إنشاء إذن التسليم.",
  "The delivery note can't be dated before the quotation.": "لا يمكن أن يكون تاريخ إذن التسليم قبل تاريخ عرض السعر.",
  "A delivery note needs at least one product. Cancel it instead.": "يجب أن يحتوي إذن التسليم على منتج واحد على الأقل. ألغِه بدلًا من ذلك.",
  "This delivery note has already been invoiced or cancelled.": "إذن التسليم هذا صدرت فاتورته أو أُلغي بالفعل.",
};
