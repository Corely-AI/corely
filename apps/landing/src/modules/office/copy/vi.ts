import {
  officeAmount,
  officeService,
  type MonthlyOfficeCopy,
  type OfficeCopy,
} from "../office-content";

// Needs native Vietnamese review before release.
export const vi: OfficeCopy = {
  meta: {
    title: "Dịch vụ giấy tờ cho chủ tiệm tại Đức – Corely Office",
    description:
      "Corely Office nhắc anh chị bổ sung chứng từ bằng tiếng Việt và lập bảng bàn giao bằng tiếng Đức cho văn phòng thuế. Xem mẫu dành cho tiệm nail.",
    imageAlt:
      "Corely Office: hỗ trợ giấy tờ hàng tháng bằng tiếng Việt cho chủ tiệm tại Đức, kèm bảng bàn giao tiếng Đức minh họa.",
  },
  chrome: {
    skipLink: "Chuyển đến nội dung",
    homeLabel: "Trang chủ Corely",
    languageNav: "Chọn ngôn ngữ",
  },
  hero: {
    eyebrow: "Corely Office · Thí điểm tại Berlin",
    heading: "Hỗ trợ giấy tờ hàng tháng cho chủ tiệm tại Đức",
    lead: "Anh chị không cần đợi văn phòng thuế hỏi mới biết còn thiếu hóa đơn nào. Corely Office đối chiếu chứng từ theo danh sách của văn phòng thuế, nhắc anh chị bằng tiếng Việt và lập bảng bàn giao bằng tiếng Đức để anh chị duyệt.",
    primaryCta: "Đăng ký cuộc gọi 15 phút",
    secondaryCta: "Xem mẫu bàn giao",
    ctaNote:
      "Đăng ký chưa phải là lịch hẹn đã xác nhận. Chúng tôi sẽ trả lời qua email hoặc điện thoại để hẹn giờ.",
    facts: [
      "Do người thật làm, không phải thêm một ứng dụng",
      "Nhắc bằng tiếng Việt, tóm tắt bằng tiếng Đức",
      "Anh chị duyệt trước khi gửi đi",
    ],
  },
  who: {
    eyebrow: "Dành cho ai",
    heading: "Cho chủ tiệm đã có văn phòng thuế",
    problem:
      "Chủ tiệm nail có hóa đơn nhà cung cấp trong email, báo cáo thanh toán thẻ trong máy POS và biên lai trong ngăn kéo — nhưng không có một danh sách chung cho biết văn phòng thuế còn thiếu gì. Thư hỏi đến bằng tiếng Đức và thường chỉ được đọc vào buổi tối.",
    pilot:
      "Chúng tôi bắt đầu với chương trình thí điểm nhỏ cho chủ tiệm tại Berlin, trước tiên là tiệm nail. Nhà hàng và các cơ sở kinh doanh nhỏ khác ở Đức có thể hỏi xem dịch vụ có phù hợp không. Nếu chưa hỗ trợ được, chúng tôi sẽ nói rõ.",
    takeover:
      "Anh chị đang tiếp quản một tiệm? Chúng tôi có thể giúp sắp xếp giấy tờ ngay từ đầu và thống nhất danh sách chứng từ với văn phòng thuế.",
    remote: "Chúng tôi làm việc với anh chị qua điện thoại, tin nhắn và email.",
  },
  how: {
    eyebrow: "Cách làm việc",
    heading: "Bốn bước mỗi tháng",
    steps: [
      {
        title: "Thống nhất danh sách",
        text: "Bắt đầu từ danh sách chứng từ của văn phòng thuế và kênh liên lạc anh chị muốn dùng: điện thoại, email hoặc ứng dụng nhắn tin.",
      },
      {
        title: "Đối chiếu và nhắc nhở",
        text: "Chúng tôi đối chiếu những gì anh chị đã gửi với danh sách và nhắc anh chị bằng tiếng Việt về giấy tờ còn thiếu.",
      },
      {
        title: "Lập bảng tóm tắt tiếng Đức",
        text: "Chúng tôi lập một bảng bàn giao ngắn bằng tiếng Đức: những gì đã đủ và những gì còn thiếu.",
      },
      {
        title: "Anh chị duyệt",
        text: "Anh chị xem lại rồi tự gửi cho văn phòng thuế, hoặc ủy quyền rõ ràng để chúng tôi liên hệ giúp.",
      },
    ],
    note: "Bản gốc vẫn nằm trong hệ thống mà anh chị và văn phòng thuế đang dùng. Giai đoạn thí điểm không yêu cầu mua phần mềm Corely mới.",
  },
  example: {
    eyebrow: "Kết quả anh chị nhận được",
    heading: "Mỗi tháng anh chị nhận được gì",
    label: "Ví dụ minh họa",
    intro:
      "Dữ liệu hư cấu. Không phải doanh nghiệp thật, quy trình đang chạy hay lời nhận xét của khách hàng.",
    ownerLabel: "Gửi anh chị, bằng tiếng Việt",
    adviserLabel: "Gửi văn phòng thuế, bằng tiếng Đức",
    statusHeading: "Trạng thái tháng 11",
    statuses: [
      { label: "Corely Office đã nhận", value: "22/24 chứng từ", state: "open" },
      { label: "Chủ tiệm đã duyệt", value: "Chưa", state: "open" },
      { label: "Đã gửi văn phòng thuế", value: "Chưa", state: "open" },
      { label: "Văn phòng thuế xác nhận đã nhận", value: "Chưa", state: "open" },
    ],
    note: "Chúng tôi chỉ ghi “đã nhận” sau khi đã kiểm tra chứng từ. Chỉ tải lên thì chưa được tính. Mỗi trạng thái được ghi riêng.",
  },
  offer: {
    eyebrow: "Dịch vụ gồm những gì",
    heading: "Dịch vụ gồm những gì và chi phí",
    intro:
      "Giá thí điểm được báo khi anh chị hỏi. Chúng tôi xác nhận phạm vi và giá bằng văn bản trước khi bắt đầu. Không thanh toán trực tuyến, không tự động gia hạn.",
    priceOnRequest: "Hỏi giá thí điểm",
    monthly: {
      name: "Hỗ trợ giấy tờ hàng tháng",
      tag: "Dịch vụ chính",
      items: [
        "Một tiệm, một văn phòng thuế",
        "Số lượng chứng từ điện tử mỗi tháng theo thỏa thuận",
        "Nhắc bổ sung giấy tờ còn thiếu bằng tiếng Việt",
        "Mỗi tháng một bảng bàn giao tiếng Đức để anh chị duyệt",
      ],
      cta: "Hỏi về hỗ trợ hàng tháng",
    },
    setup: {
      name: "Hỗ trợ khi tiếp quản tiệm",
      tag: "Một lần",
      items: [
        "Sắp xếp thư mục giấy tờ",
        "Thống nhất danh sách chứng từ với văn phòng thuế",
        "Cùng làm lần bàn giao đầu tiên",
        "Không tự động chuyển sang gói hàng tháng",
      ],
      cta: "Hỏi về hỗ trợ tiếp quản",
    },
    volumeNote:
      "Nhiều chứng từ hơn thỏa thuận? Chúng tôi trao đổi trước và thống nhất thay đổi bằng văn bản. Không có phí phát sinh tự động.",
  },
  scope: {
    eyebrow: "Ai làm việc gì",
    heading: "Vai trò rõ ràng. Anh chị luôn quyết định.",
    intro: "Corely Office hỗ trợ sắp xếp giấy tờ và điều phối công việc hành chính.",
    columns: [
      {
        title: "Corely Office",
        items: [
          "Thu thập và sắp xếp chứng từ theo danh sách của văn phòng thuế",
          "Nhắc bổ sung giấy tờ còn thiếu bằng tiếng Việt",
          "Lập bảng bàn giao bằng tiếng Đức",
        ],
      },
      {
        title: "Anh chị (chủ tiệm)",
        items: [
          "Quyết định những gì được chia sẻ",
          "Duyệt mỗi lần bàn giao trước khi gửi",
          "Giữ bản gốc chứng từ",
        ],
      },
      {
        title: "Văn phòng thuế (Steuerberater)",
        items: ["Ghi sổ và hạch toán", "Tính lương", "Khai thuế", "Tư vấn thuế và pháp lý"],
      },
    ],
    excluded:
      "Không bao gồm: hạch toán giao dịch, quyết định kế toán, tính lương, khai thuế và tư vấn thuế hoặc pháp lý cá nhân. Những việc này vẫn do Steuerberater của anh chị phụ trách.",
  },
  faq: {
    eyebrow: "Câu hỏi thường gặp",
    heading: "Hỏi và đáp",
    items: [
      {
        question: "Corely Office là gì?",
        answer: [
          "Là dịch vụ hỗ trợ giấy tờ do người thật thực hiện. Chúng tôi sắp xếp chứng từ hàng tháng theo danh sách của văn phòng thuế, nhắc anh chị bằng tiếng Việt và lập bảng tóm tắt tiếng Đức để anh chị duyệt.",
        ],
      },
      {
        question: "Đây là ứng dụng hay có người làm?",
        answer: [
          "Có người làm. Corely Office là dịch vụ do con người thực hiện, không phải một ứng dụng cần cài đặt. Anh chị vẫn dùng các công cụ đang có.",
        ],
      },
      {
        question: "Ai có thể tham gia thí điểm?",
        answer: [
          "Chủ cơ sở kinh doanh nhỏ tại Berlin, trước tiên là tiệm nail. Nhà hàng và các cơ sở nhỏ khác ở Đức có thể hỏi xem có phù hợp không. Việc nhận thêm tùy vào khả năng của chúng tôi, và chúng tôi sẽ nói rõ.",
        ],
      },
      {
        question: "Corely Office có thay thế Steuerberater không?",
        answer: [
          "Không. Corely Office giúp anh chị sắp xếp chứng từ theo danh sách của văn phòng thuế và nhắc bổ sung giấy tờ còn thiếu. Anh chị vẫn làm việc với Steuerberater của mình về các vấn đề thuế. Anh chị cũng giữ nguyên máy POS và các công cụ hiện có.",
        ],
      },
      {
        question: "Mỗi tháng tôi nhận được gì?",
        answer: [
          "Lời nhắc bằng tiếng Việt về chứng từ còn thiếu và một bảng bàn giao bằng tiếng Đức để anh chị duyệt. ",
          { text: "Xem mẫu bàn giao", href: "#example" },
          ".",
        ],
      },
      {
        question: "Chi phí bao nhiêu và nếu vượt mức thỏa thuận thì sao?",
        answer: [
          "Giá thí điểm được báo khi anh chị hỏi và xác nhận bằng văn bản trước khi bắt đầu. Nếu có nhiều chứng từ hơn thỏa thuận, chúng tôi trao đổi trước. Không có phí phát sinh tự động. ",
          { text: "Đăng ký cuộc gọi", href: "#contact" },
          ".",
        ],
      },
      {
        question: "Có bao gồm tư vấn thuế không?",
        answer: [
          "Không. Corely Office không tư vấn thuế hay pháp lý và không làm sổ sách kế toán, tính lương hay khai thuế. Những việc này do Steuerberater của anh chị phụ trách.",
        ],
      },
      {
        question: "Tôi gửi chứng từ ở đâu?",
        answer: [
          "Không gửi qua trang web này. Sau cuộc gọi làm quen, chúng tôi thống nhất cách chia sẻ chứng từ. Bản gốc vẫn nằm trong hệ thống anh chị và văn phòng thuế đang dùng. Trước đó, xin đừng gửi hóa đơn hay giấy tờ nhân viên qua email hoặc WhatsApp.",
        ],
      },
      {
        question: "Khi tiếp quản tiệm, Corely Office có giúp được không?",
        answer: [
          "Có. Gói hỗ trợ một lần giúp anh chị sắp xếp thư mục, thống nhất danh sách chứng từ với văn phòng thuế và cùng làm lần bàn giao đầu tiên.",
        ],
      },
    ],
  },
  contact: {
    eyebrow: "Liên hệ",
    heading: "Đăng ký cuộc gọi 15 phút",
    intro:
      "Gửi email hoặc nhắn WhatsApp cho chúng tôi kèm một cách liên lạc, ngôn ngữ anh chị muốn dùng và, nếu muốn, thời gian tiện gọi. Chúng tôi sẽ trả lời để hẹn giờ.",
    warning: "Xin chỉ gửi thông tin liên lạc. Đừng gửi hóa đơn hay giấy tờ nhân viên.",
    emailButton: "Gửi email cho Corely Office",
    copyLabel: "Hoặc sao chép địa chỉ:",
    copyButton: "Sao chép",
    copied: "Đã sao chép địa chỉ email.",
    copyFailed: "Không sao chép được. Anh chị vui lòng chọn địa chỉ và sao chép thủ công.",
    noBooking: "Gửi tin nhắn chưa phải là đặt lịch. Chúng tôi sẽ trả lời để xác nhận thời gian.",
    whatsappButton: "Nhắn tin qua WhatsApp",
    whatsappLabel: "WhatsApp:",
    whatsappText:
      "Xin chào Corely Office, tôi muốn đăng ký cuộc gọi 15 phút.\nNgôn ngữ:\nThời gian tiện gọi (không bắt buộc):",
    whatsappNote:
      "WhatsApp do Meta vận hành. Tin nhắn gửi qua WhatsApp tuân theo chính sách quyền riêng tư của Meta.",
    privacy: [
      "Chúng tôi chỉ dùng thông tin liên lạc để trả lời yêu cầu của anh chị. Xem ",
      { text: "chính sách quyền riêng tư", href: "/privacy" },
      " (bằng tiếng Anh).",
    ],
    mail: {
      subject: {
        unsure: "Corely Office – Đăng ký cuộc gọi",
        monthly: "Corely Office – Đăng ký cuộc gọi (hỗ trợ hàng tháng)",
        setup: "Corely Office – Đăng ký cuộc gọi (tiếp quản tiệm)",
      },
      body: "Cách liên lạc (điện thoại hoặc email):\nNgôn ngữ:\nThời gian tiện gọi (không bắt buộc):\n\nXin đừng đính kèm hóa đơn hay giấy tờ nhân viên.",
    },
  },
  footer: {
    about:
      "Corely Office là dịch vụ hỗ trợ giấy tờ của Corely, bộ ứng dụng kinh doanh nguồn mở được kết nối.",
    home: "Trang chủ Corely",
    privacy: "Quyền riêng tư",
    terms: "Điều khoản",
    legalLanguageNote: "Chính sách quyền riêng tư và điều khoản bằng tiếng Anh.",
  },
};

const { cash, card, expense, checked, documents } = officeService.monthlyExample;
const amount = (value: number) => officeAmount("vi", value);
const rate = `${amount(officeService.monthlyStartingPrice)}/tháng`;
const price = `từ ${rate}`;

export const viMonthly: MonthlyOfficeCopy = {
  meta: {
    title: `Dịch vụ kế toán tại Đức ${price} | Corely Office`,
    description: `Dịch vụ kế toán hàng tháng tại Đức ${price}. Anh chị gửi hóa đơn, xem lại bằng tiếng Việt rồi duyệt bản tiếng Đức. Dành cho các tiệm trên khắp nước Đức.`,
    imageAlt: `Corely Office · Dịch vụ kế toán hàng tháng tại Đức ${price}`,
  },
  eyebrow: "Corely Office · Hỗ trợ bằng tiếng Việt",
  heading: "Dịch vụ kế toán hàng tháng tại Đức –",
  price,
  lead: "Anh chị chụp ảnh hóa đơn hoặc gửi file. Corely ghi lại tiền vào, tiền ra. Thiếu tờ nào, Corely nhắc tờ đó. Anh chị xem lại bằng tiếng Việt.",
  priceNote: `${amount(officeService.monthlyStartingPrice)} là mức khởi điểm.`,
  terms:
    "Corely báo phí theo tháng trước khi làm. Phí khai thuế và phí của người làm thuế (Steuerberater) tính riêng.",
  exampleLink: "Xem ví dụ của chị Mai",
  location: "Anh chị có thể hỏi dịch vụ ở bất kỳ đâu tại Đức.",
  how: {
    eyebrow: "Xem thử cách Corely sẽ hoạt động",
    heading: "Corely giúp anh chị thế nào?",
    steps: [
      {
        title: "Gửi giấy tờ",
        text: "Sau khi đăng ký, anh chị mở Corely để gửi yêu cầu kèm ảnh hóa đơn hoặc file bán hàng. Cứ viết bằng tiếng Việt.",
      },
      {
        title: "Corely kiểm tra",
        text: "Corely đọc hóa đơn và ghi lại các khoản thu, chi. Có người kiểm tra lại. Nếu thiếu giấy tờ, Corely nói rõ cần bổ sung tờ nào.",
      },
      {
        title: "Xem lại và gửi đi",
        text: "Anh chị mở tài khoản Corely để xem số tiền và giấy tờ còn thiếu. Khi thấy đúng, anh chị duyệt bản tiếng Đức rồi gửi cho người làm thuế.",
      },
    ],
    note: "Anh chị chưa đồng ý thì Corely chưa gửi.",
  },
  documentChannel: "Hiện tại, anh chị và Corely sẽ thống nhất riêng cách gửi giấy tờ khi bắt đầu.",
  example: {
    heading: `Bán được ${amount(cash + card)}, sao trong két chỉ thêm ${amount(cash - expense)}?`,
    label: "Ví dụ minh họa · Tiệm của chị Mai",
    owner: "Chị Mai gửi trong Corely",
    reply: "Corely trả lời",
    table: "Hôm nay",
    amounts: [
      "Khách trả tiền mặt",
      "Tiền mặt mua đồ",
      "Tiền trong két tăng thêm",
      "Khách trả bằng thẻ",
    ],
    missing: `Còn thiếu 1 tờ · Chị gửi thêm ảnh hóa đơn mua đồ ${amount(expense)} trong Corely nhé.`,
    handover: "Cuối tháng, anh chị nhìn thấy gì?",
    snapshot: [
      `Đã kiểm tra ${checked} trong ${documents} giấy tờ.`,
      `Còn thiếu hóa đơn mua đồ ${amount(expense)}.`,
      "Anh chị chưa duyệt. Chưa gửi cho người làm thuế.",
    ],
    german: "Xem mẫu tiếng Đức",
    details: "Xem chi tiết",
    statuses: [
      { label: "Đã nhận", value: `${checked} trong ${documents} giấy tờ`, state: "open" },
      { label: "Đã kiểm tra", value: `${checked} giấy tờ đã nhận`, state: "done" },
      { label: "Anh chị duyệt", value: "Chưa duyệt", state: "open" },
      { label: "Gửi cho người làm thuế", value: "Chưa gửi", state: "open" },
      { label: "Người làm thuế xác nhận", value: "Chưa xác nhận", state: "open" },
    ],
  },
  offer: {
    heading: "Mỗi tháng hết bao nhiêu?",
    intro: "Dành cho một cửa hàng nhỏ có ít giấy tờ, với số lượng đã thống nhất trước.",
    items: [
      "Kiểm tra hóa đơn và ghi lại các khoản thu, chi đã thỏa thuận.",
      "Hỗ trợ ghi sổ quỹ tiền mặt (Kassenbuch) cho các khoản thu, chi đã thỏa thuận.",
      "Nhắc bằng tiếng Việt nếu thiếu giấy tờ.",
      "Chuẩn bị một bản tổng hợp bằng tiếng Đức mỗi tháng để anh chị duyệt.",
    ],
    moreQuestion: "Nếu tháng này có nhiều hóa đơn hơn thì sao?",
    moreAnswer:
      "Corely sẽ hỏi trước. Chỉ khi anh chị đồng ý bằng văn bản thì mức phí mới thay đổi.",
    quoteQuestion: "Tôi muốn biết chính xác giá của tiệm mình.",
    quoteAnswer:
      "Anh chị chỉ cần cho biết mình bán gì, mỗi tháng có khoảng bao nhiêu hóa đơn và khách thường trả bằng cách nào. Chưa biết con số chính xác cũng được. Anh chị đồng ý bằng văn bản rồi Corely mới bắt đầu.",
    whatsapp: "Hỏi giá cho tiệm của tôi qua WhatsApp",
    setup: "Hỗ trợ khi mới nhận lại tiệm",
    setupQuote: "Hỏi giá riêng",
  },
  faq: {
    eyebrow: "",
    heading: "Anh chị có thể đang thắc mắc",
    items: [
      {
        question: "Tôi không biết tiếng Đức, có dùng được không?",
        answer: [
          "Được. Anh chị cứ hỏi bằng tiếng Việt. Corely giải thích giấy tờ còn thiếu và chuẩn bị bản tiếng Đức để anh chị gửi đi.",
        ],
      },
      {
        question: "Tôi bán quần áo online, mỗi tháng có hàng trăm đơn nhỏ thì sao?",
        answer: [
          "Anh chị cho biết mình bán trên trang nào, khoảng bao nhiêu đơn và có nhiều đơn trả lại không. Corely xem có thể dùng file bán hàng của shop không rồi báo phí theo tháng. Anh chị chưa cần gửi từng hóa đơn khi hỏi giá.",
        ],
      },
      {
        question: "Tôi chưa có người làm thuế thì sao?",
        answer: [
          "Anh chị vẫn có thể hỏi giá. Corely sẽ nói rõ phần nào làm được trước. Nếu cần tìm người làm thuế, anh chị có thể xem ",
          { text: "cách tìm và mẫu thư tiếng Đức", href: "/vi/so-tay" },
          ".",
        ],
      },
      {
        question: `${amount(officeService.monthlyStartingPrice)} có bao gồm khai thuế không?`,
        answer: [
          "Không. Phí này dành cho phần việc đã thỏa thuận với Corely. Người làm thuế báo phí riêng cho việc khai thuế và tư vấn thuế.",
        ],
      },
      {
        question: "Corely hỗ trợ ghi sổ quỹ tiền mặt (Kassenbuch) như thế nào?",
        answer: [
          "Mỗi ngày, anh chị ghi tiền mặt thu vào, chi ra và lưu chứng từ kèm theo. Cuối ngày, anh chị đếm tiền trong két rồi đối chiếu với số dư trên sổ. Corely sẽ cùng anh chị thống nhất phần việc cần hỗ trợ.",
        ],
      },
      {
        question: "Ai kiểm tra số tiền?",
        answer: [
          "Phần mềm giúp đọc hóa đơn. Người phụ trách kiểm tra lại. Nếu thấy sai, anh chị có thể báo để kiểm tra trước khi gửi đi.",
        ],
      },
      {
        question: "Tôi gửi ảnh hóa đơn qua WhatsApp được không?",
        answer: [
          "WhatsApp và email ở đây chỉ để hỏi dịch vụ. Sau khi đăng ký, Corely sẽ chỉ anh chị nơi gửi giấy tờ của tiệm.",
        ],
      },
    ],
  },
  contact: {
    heading: "Anh chị cứ hỏi bằng tiếng Việt",
    email: "Gửi email cho Ha",
    whatsapp: "Nhắn WhatsApp cho Ha",
    warning: "Hỏi giá không cần tài khoản. Đừng gửi hóa đơn hoặc sao kê qua WhatsApp hay email.",
    call: "Hẹn gọi 15 phút",
    inquiry: {
      subject: "Hỏi giá dịch vụ kế toán hàng tháng tại Đức",
      message: `Chào Ha, tôi muốn hỏi giá dịch vụ kế toán ${price}. Tôi cần cho biết những gì?`,
    },
    setupInquiry:
      "Chào Ha, tôi muốn hỏi giá hỗ trợ khi mới nhận lại tiệm. Tôi cần cho biết những gì?",
  },
  footer: "Corely Office · Dịch vụ kế toán hàng tháng cho tiệm nhỏ tại Đức. Đây là bản xem thử.",
};

export const monthlyConversation = {
  owner: `Hôm nay khách trả ${amount(cash)} tiền mặt và ${amount(card)} bằng thẻ. Chị lấy ${amount(expense)} trong két mua đồ cho tiệm.`,
  reply: `Hôm nay chị bán được ${amount(cash + card)}. Trong két có thêm ${amount(cash - expense)} vì chị đã lấy ${amount(expense)} đi mua đồ. Còn ${amount(card)} khách trả bằng thẻ nên không nằm trong két.`,
};
