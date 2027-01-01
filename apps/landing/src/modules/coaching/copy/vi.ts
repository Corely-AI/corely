import type { CoachingCopy } from "../coaching-copy";

const copy: CoachingCopy = {
  meta: {
    title: "Corely cho coach — Đã thanh toán, đã ký, đã chuẩn bị.",
    description:
      "Buổi coaching được thanh toán, ký hợp đồng và chuẩn bị xong trước khi gặp. Đặt lịch qua Stripe, ký hợp đồng, bảng hỏi chuẩn bị và tổng kết, cùng một hồ sơ cho mỗi khách hàng.",
  },
  hero: {
    eyebrow: "Corely cho coach",
    titleLine1: "Đã thanh toán, đã ký, đã chuẩn bị.",
    titleLine2: "Trước khi bạn gặp khách.",
    lead: "Khách hàng đặt lịch và thanh toán, ký thỏa thuận và hoàn thành phần chuẩn bị. Bạn bước vào buổi gặp với đầy đủ bối cảnh. Phần tổng kết được gửi tự động, và mọi tài liệu đều nằm trong hồ sơ của khách hàng.",
    primaryCta: "Đăng ký dùng sớm",
    secondaryCta: "Xem quy trình",
    audience:
      "Dành cho coach, nhà tư vấn và chuyên gia làm việc với khách hàng theo từng buổi hoặc theo chương trình dài.",
  },
  preview: {
    label: "Ví dụ minh họa một hợp đồng coaching, không phải ảnh chụp sản phẩm thực",
    kicker: "Hợp đồng coaching",
    title: "Coaching lãnh đạo · Buổi 1",
    time: "Thứ Năm, 10:00 · 60 phút",
    status: "Sẵn sàng cho buổi gặp",
    timeline: [
      "Đã thanh toán qua Stripe",
      "Đã ký thỏa thuận",
      "Đã nộp phần chuẩn bị",
      "Đã gửi link cuộc họp",
      "Tổng kết sau buổi gặp 20 phút",
    ],
    done: "đã xong",
    next: "tiếp theo",
    aiLead: "Trước khi bắt đầu:",
    aiText: "khách hàng muốn cải thiện việc giao việc và đã nhắc đến một lời hứa từ tháng trước.",
    caption: "Ví dụ minh họa. Tên và thời gian chỉ là dữ liệu mẫu.",
  },
  workflow: {
    eyebrow: "Một quy trình, từ đặt lịch đến tổng kết",
    titleLine1: "Mọi thủ tục quanh một buổi coaching,",
    titleLine2: "được xử lý theo đúng thứ tự.",
    body: [
      "Mỗi bước chờ bước trước hoàn tất. Chưa có link cuộc họp trước khi thanh toán và ký. Chưa chốt ngày cho đến khi hợp đồng được ký.",
      "Chọn thỏa thuận, bảng hỏi, thời điểm gửi và link cuộc họp một lần. Corely chạy cùng một trình tự cho mọi lượt đặt lịch.",
    ],
    stepLabel: "Bước {n}",
    steps: [
      {
        title: "Khách hàng đặt lịch và thanh toán.",
        description:
          "Khách hàng chọn giờ trống và thanh toán qua Stripe. Khung giờ được giữ trong lúc hoàn tất đặt lịch, nên hai người không thể đặt trùng một buổi.",
        detail: "Đặt lịch · Thanh toán Stripe",
      },
      {
        title: "Hóa đơn và hợp đồng được gửi tiếp.",
        description:
          "Khi thanh toán xong, hóa đơn được phát hành và thỏa thuận của bạn được gửi để ký. Buổi gặp chỉ được xác nhận sau khi khách hàng ký. Nếu quá hạn ký, khung giờ được giải phóng và khoản thanh toán được hoàn lại.",
        detail: "Hóa đơn · Corely Sign",
      },
      {
        title: "Phần chuẩn bị đến đúng lúc.",
        description:
          "Bảng hỏi chuẩn bị được gửi vào thời điểm bạn chọn, ví dụ một ngày trước buổi gặp. Câu trả lời được lưu thành PDF cho coach phụ trách.",
        detail: "Câu hỏi của bạn · Lịch của bạn",
      },
      {
        title: "Link cuộc họp đến sau cùng.",
        description:
          "Đã thanh toán, đã ký và đã chuẩn bị: khi bảng hỏi được nộp, khách hàng nhận link tham gia cuộc họp trực tuyến.",
        detail: "URL cuộc họp của bạn",
      },
      {
        title: "Tổng kết sau buổi gặp.",
        description:
          "Đánh dấu buổi gặp đã hoàn thành và ghi chú riêng. Bảng hỏi tổng kết được gửi sau khoảng thời gian bạn đặt, ví dụ 20 phút.",
        detail: "Ghi chú riêng · Thời gian chờ tùy chỉnh",
      },
      {
        title: "Mọi thứ nằm cùng khách hàng.",
        description:
          "Mỗi khách hàng có một hồ sơ coaching trong CRM, chỉ coach phụ trách xem được. Khách hàng có thể tải hóa đơn, thỏa thuận đã ký, phần chuẩn bị và tổng kết thành một gói PDF.",
        detail: "Hồ sơ CRM · Gói PDF",
      },
    ],
  },
  privacy: {
    eyebrow: "Xây dựng để khách hàng tin tưởng",
    title: "Riêng tư theo mặc định.",
    items: [
      {
        title: "Chỉ coach phụ trách.",
        description:
          "Lịch sử coaching, câu trả lời chuẩn bị và tổng kết của khách hàng chỉ giới hạn trong không gian làm việc của bạn và coach phụ trách khách hàng đó.",
      },
      {
        title: "AI dựa trên hồ sơ.",
        description:
          "Yêu cầu tóm tắt những gì khách hàng đã trao đổi hoặc cam kết. Bản tóm tắt chỉ đọc các tài liệu gắn với hợp đồng đó và chỉ dành cho coach được cấp quyền.",
      },
    ],
  },
  requested: {
    eyebrow: "Cùng các coach định hình",
    title: "Hơn cả một buổi riêng lẻ.",
    body: "Ba tính năng này do các coach đề xuất. Chúng dựa trên cùng một quy trình coaching, và bạn chọn tính năng mình muốn dùng.",
    items: [
      {
        title: "Chương trình nhiều buổi",
        description:
          "Một lần thanh toán và một thỏa thuận cho chương trình tối đa 52 buổi. Sau khi ký, các buổi được đặt cùng giờ trong ngày, cách nhau một đến bốn tuần. Phần chuẩn bị và tổng kết lặp lại cho mỗi buổi.",
      },
      {
        title: "AI cho khách hàng của bạn",
        description:
          "Khách hàng có thể hỏi về lịch sử coaching của chính họ. Câu trả lời chỉ dùng ngày các buổi và câu trả lời bảng hỏi của họ, đồng thời nêu rõ buổi được dùng. Ghi chú riêng của bạn không bao giờ được đưa vào.",
      },
      {
        title: "Bản dịch từ cộng đồng",
        description:
          "Chia sẻ liên kết để cộng đồng của bạn đề xuất bản dịch cho các màn hình coaching và trang dành cho khách hàng. Không có gì xuất hiện trong không gian làm việc cho đến khi bạn duyệt.",
      },
    ],
  },
  faq: {
    title: "Câu hỏi các coach thường đặt ra.",
    items: [
      [
        "Hiện đã dùng được chưa?",
        "Quy trình coaching đã được xây dựng và đang chuẩn bị cho những coach đầu tiên. Hãy đăng ký dùng sớm, chúng tôi sẽ cùng bạn thiết lập, bao gồm tài khoản Stripe, mẫu thỏa thuận và các bảng hỏi.",
      ],
      [
        "Hỗ trợ những ngôn ngữ nào?",
        "Trang này và giao diện ứng dụng Corely có mười ngôn ngữ. Một số màn hình coaching chưa được dịch đầy đủ, và bạn có thể cùng cộng đồng hoàn thiện cho không gian làm việc của mình. Tên gói dịch vụ và nội dung bảng hỏi có thể viết riêng cho từng ngôn ngữ.",
      ],
      [
        "Ai xem được tài liệu của khách hàng?",
        "Hồ sơ coaching giới hạn trong không gian làm việc của bạn và coach phụ trách. Ghi chú riêng của buổi gặp chỉ coach xem được và không nằm trong gói tải về của khách hàng.",
      ],
      [
        "Tôi có cần các ứng dụng kế toán của Corely không?",
        "Không. Hóa đơn được phát hành như một phần của việc đặt lịch, các ứng dụng tài chính khác là tùy chọn. Hãy bắt đầu với coaching và thêm ứng dụng khác khi công việc cần.",
      ],
      [
        "Cả nhóm có làm việc chung một nơi được không?",
        "Có. Các coach dùng chung một không gian làm việc và CRM, trong khi lịch sử coaching của mỗi khách hàng thuộc về coach phụ trách.",
      ],
    ],
  },
  closing: {
    title: "Dành thời gian cho việc coaching.",
    body: "Hãy kể cho chúng tôi cách bạn đang làm việc. Chúng tôi sẽ cùng bạn thiết lập quy trình coaching đầu tiên.",
    cta: "Đăng ký dùng sớm",
  },
};

export default copy;
