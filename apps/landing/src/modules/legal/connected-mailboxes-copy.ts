/**
 * Privacy disclosure for Gmail and Microsoft 365 mailboxes connected to Corely CRM by OAuth.
 * Every statement follows the implementation in `services/api/src/modules/integrations`
 * (mail OAuth scopes, encrypted tokens, Disconnect) and `services/api/src/modules/crm-mail`
 * (metadata and preview sync, sharing into CRM records), and the production setup: Supabase
 * Postgres, Google Secret Manager, the AI providers and Langfuse. Update them together.
 */
export const connectedMailboxesNoticeId = "connected-mailboxes";

export const googleUserDataPolicyUrl =
  "https://developers.google.com/terms/api-services-user-data-policy";

/**
 * Google's required Limited Use sentence, verbatim and in English, split around the policy link:
 * "Corely's use and transfer of information received from Google APIs to any other app will
 * adhere to the Google API Services User Data Policy, including the Limited Use requirements."
 */
export const googleLimitedUseStatement = {
  before:
    "Corely's use and transfer of information received from Google APIs to any other app will adhere to the ",
  policy: "Google API Services User Data Policy",
  after: ", including the Limited Use requirements.",
} as const;

export type PolicyText = ReadonlyArray<string | { href: string; label: string }>;

export interface ConnectedMailboxesCopy {
  heading: string;
  intro: string;
  accessLead: string;
  access: ReadonlyArray<{ label: string; scopes: string; text: string }>;
  storage: string;
  sharing: string;
  ai: string;
  aiProviders: string;
  commitmentsLead: string;
  commitments: readonly string[];
  securityHeading: string;
  securityLead: string;
  security: ReadonlyArray<{ label: string; text: string }>;
  /** Translation of the Limited Use sentence; English renders `googleLimitedUseStatement`. */
  limitedUse: PolicyText | null;
  revokeHeading: string;
  revoke: PolicyText;
  retention: PolicyText;
}

const googleConnections = {
  href: "https://myaccount.google.com/connections",
  label: "myaccount.google.com/connections",
};
const microsoftConsent = { href: "https://microsoft.com/consent", label: "microsoft.com/consent" };
const microsoftMyApps = { href: "https://myapps.microsoft.com", label: "myapps.microsoft.com" };
const contact = { href: "mailto:hi@corely.one", label: "hi@corely.one" };

export const connectedMailboxesCopy: Record<"en" | "de" | "vi", ConnectedMailboxesCopy> = {
  en: {
    heading: "Connected mailboxes: Gmail and Microsoft 365",
    intro:
      "In Corely CRM, a workspace member who may manage integrations can connect a Gmail or Microsoft 365 mailbox by signing in with Google or Microsoft. This section explains which Google and Microsoft account data Corely accesses through that connection and how Corely uses it. It applies only to mailboxes you connect.",
    accessLead:
      "When you connect a mailbox, Corely asks for these permissions and uses each one only as described:",
    access: [
      {
        label: "Send email as you",
        scopes: "Gmail gmail.send, Microsoft Mail.Send",
        text: "Corely sends the CRM emails that authorized members of your workspace write and send in CRM, from the connected address. Corely does not send email on its own.",
      },
      {
        label: "Read your email",
        scopes: "Microsoft Mail.Read, Microsoft 365 only",
        text: "Corely syncs your Microsoft 365 mail into CRM so that replies from your contacts appear next to your CRM work. A sync runs when an authorized member starts it. For each message, Corely stores the sender, recipients, subject, dates, message and conversation IDs, and the short preview text that Microsoft provides. Corely does not download full message bodies or attachments, and it reads only the Inbox. Corely does not ask to read Gmail and does not read messages in a Gmail account you connect by signing in with Google.",
      },
      {
        label: "Your account email address",
        scopes: "openid and email; Microsoft also User.Read",
        text: "Corely reads the address of the account you sign in with to label the connection and to check that a reconnection uses the same account.",
      },
      {
        label: "Access and refresh tokens",
        scopes: "Gmail offline access, Microsoft offline_access",
        text: "Google and Microsoft give Corely tokens so it can send, and for Microsoft 365 also sync, within these permissions without you signing in each time. Corely stores the tokens, their expiry time and the permissions you granted.",
      },
    ],
    storage:
      "Corely stores the tokens encrypted (AES-256-GCM) in its database and uses them only on its servers to send mail and, for Microsoft 365, sync mail for that mailbox. Synced messages, and the records of emails sent from CRM, stay in your workspace. In CRM, only members that a mailbox manager approves for that mailbox can read it or send from it.",
    sharing:
      "A synced or sent message’s content is added to a CRM contact, deal or lead only when a member with access chooses to share it and confirms. Corely then copies its subject and preview into that record’s activity timeline. When an email is sent from a record, or CRM recognizes a person’s reply to it, CRM adds an entry to that timeline without the subject or preview. If an email already has such an entry on a record, sharing it there keeps the entry and copies nothing.",
    ai: "CRM AI features, such as deal insights, drafted follow-up messages and Copilot follow-up suggestions, can use a record’s activity timeline. If your workspace uses them on a record that holds a shared email, Corely sends that email’s subject and preview to its AI model provider to generate the feature’s result. Mail that has not been shared is not given to AI features.",
    aiProviders:
      "These features use AI models from OpenAI and Anthropic through their business APIs. Corely does not allow either provider to train models on this data. Corely also logs Copilot conversations with Langfuse, hosted in the EU, to find and fix errors. Those logs can contain text that Copilot took from a shared email.",
    commitmentsLead: "For data received from Google or Microsoft through a connected mailbox:",
    commitments: [
      "Corely does not use it for advertising.",
      "Corely does not sell it.",
      "Corely does not use it to develop, improve or train generalized artificial intelligence or machine learning models.",
      "Corely staff do not read it, except with your consent (for example, when you ask for support with a specific message), when needed for security purposes such as investigating abuse, or when the law requires it.",
      "Corely shares it only with service providers that run the features described here, such as the hosting, AI and logging providers, or when the law requires it.",
    ],
    limitedUse: null,
    securityHeading: "How Corely protects this data",
    securityLead: "These measures apply to data from connected Google and Microsoft accounts:",
    security: [
      {
        label: "In transit",
        text: "Data is encrypted with TLS between your browser and Corely, and between Corely and Google, Microsoft and the AI and logging providers. The connection to Corely’s database is also encrypted, and Corely checks the database server’s certificate.",
      },
      {
        label: "At rest",
        text: "The database and its backups are encrypted with AES-256 by Corely’s database provider, Supabase. Corely encrypts access and refresh tokens a second time before storing them. The key for that is kept in a separate secret manager, not in the database.",
      },
      {
        label: "Sign-in",
        text: "You sign in on Google’s or Microsoft’s own page, so Corely never sees your password. Tokens stay on Corely’s servers and are not sent to your browser.",
      },
      {
        label: "Access in Corely",
        text: "Each request is checked against your workspace and your permissions. A mailbox manager decides who can read a mailbox or send from it, and must approve this again if the connection changes.",
      },
      {
        label: "Records of activity",
        text: "Corely records in an audit log when a mailbox is connected or disconnected, when access to it changes, and when email is sent from it.",
      },
      {
        label: "Staff access",
        text: "Only Corely staff who operate the service can access production systems, and the limits on reading your data listed above apply to them.",
      },
      {
        label: "Incidents",
        text: "If a security incident affects your data, Corely investigates it and informs you and the authorities as the law requires.",
      },
    ],
    revokeHeading: "Disconnecting and revoking access",
    revoke: [
      "To disconnect a mailbox, open Email Settings in Corely CRM and choose Disconnect. Corely deletes the stored tokens and stops sending and syncing for that mailbox. Disconnecting does not remove Corely from your Google or Microsoft account, so you can also revoke access there: for Google at ",
      googleConnections,
      " (Third-party apps with account access). For a personal Microsoft account, use ",
      microsoftConsent,
      ". For a work or school account, revoke permissions you granted in My Apps at ",
      microsoftMyApps,
      ", or contact your organization’s administrator for permissions granted on your behalf. Once Google or Microsoft rejects Corely’s tokens, Corely stops using the connection and asks for a new sign-in.",
    ],
    retention: [
      "Messages that were already synced, and emails shared into CRM records, stay in your workspace after you disconnect. To have them deleted, email ",
      contact,
      ".",
    ],
  },
  de: {
    heading: "Verbundene Postfächer: Gmail und Microsoft 365",
    intro:
      "In Corely CRM kann ein Workspace-Mitglied mit der Berechtigung zur Verwaltung von Integrationen ein Gmail- oder Microsoft-365-Postfach verbinden, indem es sich bei Google oder Microsoft anmeldet. Dieser Abschnitt erklärt, auf welche Daten Ihres Google- oder Microsoft-Kontos Corely über diese Verbindung zugreift und wie Corely sie verwendet. Er gilt nur für Postfächer, die Sie verbinden.",
    accessLead:
      "Beim Verbinden eines Postfachs fragt Corely nach diesen Berechtigungen und nutzt jede nur wie beschrieben:",
    access: [
      {
        label: "E-Mails in Ihrem Namen senden",
        scopes: "Gmail gmail.send, Microsoft Mail.Send",
        text: "Corely sendet die CRM-E-Mails, die berechtigte Mitglieder Ihres Workspace im CRM verfassen und absenden, von der verbundenen Adresse. Corely sendet keine E-Mails von sich aus.",
      },
      {
        label: "Ihre E-Mails lesen",
        scopes: "Microsoft Mail.Read, nur Microsoft 365",
        text: "Corely synchronisiert Ihre Microsoft-365-E-Mails ins CRM, damit Antworten Ihrer Kontakte neben Ihrer CRM-Arbeit erscheinen. Eine Synchronisierung läuft, wenn ein berechtigtes Mitglied sie startet. Für jede Nachricht speichert Corely Absender, Empfänger, Betreff, Zeitpunkte, Nachrichten- und Konversations-IDs sowie den kurzen Vorschautext, den Microsoft bereitstellt. Corely lädt keine vollständigen Nachrichtentexte oder Anhänge herunter und liest nur den Posteingang. Für Gmail fragt Corely keine Leseberechtigung an und liest keine Nachrichten in einem Gmail-Konto, das Sie über die Google-Anmeldung verbinden.",
      },
      {
        label: "Die E-Mail-Adresse Ihres Kontos",
        scopes: "openid und email; bei Microsoft zusätzlich User.Read",
        text: "Corely liest die Adresse des angemeldeten Kontos, um die Verbindung zu benennen und zu prüfen, dass eine erneute Verbindung dasselbe Konto verwendet.",
      },
      {
        label: "Zugriffs- und Aktualisierungstoken",
        scopes: "Gmail Offline-Zugriff, Microsoft offline_access",
        text: "Google und Microsoft stellen Corely Token aus, damit Corely im Rahmen dieser Berechtigungen senden und bei Microsoft 365 auch synchronisieren kann, ohne dass Sie sich jedes Mal anmelden. Corely speichert die Token, ihren Ablaufzeitpunkt und die erteilten Berechtigungen.",
      },
    ],
    storage:
      "Corely speichert die Token verschlüsselt (AES-256-GCM) in seiner Datenbank und verwendet sie nur auf seinen Servern, um für dieses Postfach zu senden und bei Microsoft 365 auch zu synchronisieren. Synchronisierte Nachrichten und die Einträge zu E-Mails, die aus dem CRM gesendet wurden, bleiben in Ihrem Workspace. Im CRM können nur Mitglieder, die eine Postfachverwaltung für dieses Postfach freigibt, es lesen oder daraus senden.",
    sharing:
      "Der Inhalt einer synchronisierten oder gesendeten Nachricht wird einem CRM-Kontakt, -Deal oder -Lead nur hinzugefügt, wenn ein Mitglied mit Zugriff sie teilt und dies bestätigt. Corely kopiert dann Betreff und Vorschau in die Aktivitätenchronik dieses Datensatzes. Wird eine E-Mail aus einem Datensatz gesendet oder erkennt das CRM die Antwort einer Person darauf, fügt es dieser Chronik einen Eintrag ohne Betreff und Vorschau hinzu. Hat eine E-Mail in einem Datensatz bereits einen solchen Eintrag, bleibt er beim Teilen für diesen Datensatz bestehen und es wird nichts kopiert.",
    ai: "CRM-KI-Funktionen wie Deal-Einblicke, entworfene Folgenachrichten und Folgevorschläge des Copilot können die Aktivitätenchronik eines Datensatzes verwenden. Nutzt Ihr Workspace sie für einen Datensatz mit einer geteilten E-Mail, sendet Corely Betreff und Vorschau dieser E-Mail an seinen KI-Modellanbieter, um das Ergebnis der Funktion zu erzeugen. Nicht geteilte E-Mails erhalten KI-Funktionen nicht.",
    aiProviders:
      "Diese Funktionen nutzen KI-Modelle von OpenAI und Anthropic über deren Programmierschnittstellen (APIs) für Unternehmen. Corely erlaubt keinem der beiden Anbieter, Modelle mit diesen Daten zu trainieren. Außerdem protokolliert Corely Copilot-Unterhaltungen bei Langfuse, gehostet in der EU, um Fehler zu finden und zu beheben. Diese Protokolle können Text enthalten, den Copilot aus einer geteilten E-Mail übernommen hat.",
    commitmentsLead:
      "Für Daten, die Corely über ein verbundenes Postfach von Google oder Microsoft erhält, gilt:",
    commitments: [
      "Corely verwendet sie nicht für Werbung.",
      "Corely verkauft sie nicht.",
      "Corely verwendet sie nicht, um allgemeine Modelle für künstliche Intelligenz oder maschinelles Lernen zu entwickeln, zu verbessern oder zu trainieren.",
      "Mitarbeitende von Corely lesen sie nicht, außer mit Ihrer Einwilligung (zum Beispiel, wenn Sie um Unterstützung zu einer bestimmten Nachricht bitten), wenn es aus Sicherheitsgründen nötig ist, etwa zur Untersuchung von Missbrauch, oder wenn das Gesetz es verlangt.",
      "Corely gibt sie nur an Dienstleister weiter, die die hier beschriebenen Funktionen betreiben, etwa die Anbieter für Hosting, KI und Protokollierung, oder wenn das Gesetz es verlangt.",
    ],
    limitedUse: [
      "Die Nutzung und Übertragung von Informationen, die Corely über Google-APIs erhält, an andere Apps erfolgt gemäß der ",
      { href: googleUserDataPolicyUrl, label: googleLimitedUseStatement.policy },
      ", einschließlich der Anforderungen an die eingeschränkte Nutzung (Limited Use). Maßgeblich ist der englische Wortlaut:",
    ],
    securityHeading: "Wie Corely diese Daten schützt",
    securityLead: "Diese Maßnahmen gelten für Daten aus verbundenen Google- und Microsoft-Konten:",
    security: [
      {
        label: "Bei der Übertragung",
        text: "Daten werden zwischen Ihrem Browser und Corely sowie zwischen Corely und Google, Microsoft und den Anbietern für KI und Protokollierung mit TLS verschlüsselt. Auch die Verbindung zur Datenbank von Corely ist verschlüsselt, und Corely prüft das Zertifikat des Datenbankservers.",
      },
      {
        label: "Bei der Speicherung",
        text: "Die Datenbank und ihre Sicherungen werden vom Datenbankanbieter Supabase mit AES-256 verschlüsselt. Zugriffs- und Aktualisierungstoken verschlüsselt Corely vor dem Speichern zusätzlich selbst. Der Schlüssel dafür liegt in einer getrennten Verwaltung für geheime Schlüssel, nicht in der Datenbank.",
      },
      {
        label: "Anmeldung",
        text: "Sie melden sich auf der eigenen Seite von Google oder Microsoft an. Corely sieht Ihr Passwort daher nie. Token bleiben auf den Servern von Corely und werden nicht an Ihren Browser gesendet.",
      },
      {
        label: "Zugriff in Corely",
        text: "Jede Anfrage wird anhand Ihres Workspace und Ihrer Berechtigungen geprüft. Eine Postfachverwaltung entscheidet, wer ein Postfach lesen oder daraus senden darf, und muss dies erneut freigeben, wenn sich die Verbindung ändert.",
      },
      {
        label: "Protokollierung",
        text: "Corely hält in einem Prüfprotokoll fest, wann ein Postfach verbunden oder getrennt wird, wann sich der Zugriff darauf ändert und wann daraus E-Mails gesendet werden.",
      },
      {
        label: "Zugriff durch Mitarbeitende",
        text: "Nur Mitarbeitende von Corely, die den Dienst betreiben, haben Zugriff auf die Produktivsysteme. Für sie gelten die oben genannten Grenzen beim Lesen Ihrer Daten.",
      },
      {
        label: "Sicherheitsvorfälle",
        text: "Betrifft ein Sicherheitsvorfall Ihre Daten, untersucht Corely ihn und informiert Sie und die Behörden, wie es das Gesetz verlangt.",
      },
    ],
    revokeHeading: "Verbindung trennen und Zugriff widerrufen",
    revoke: [
      "Um ein Postfach zu trennen, öffnen Sie in Corely CRM die E-Mail-Einstellungen und wählen Sie „Trennen“. Corely löscht die gespeicherten Token und beendet Senden und Synchronisieren für dieses Postfach. Das Trennen entfernt Corely nicht aus Ihrem Google- oder Microsoft-Konto. Sie können den Zugriff dort zusätzlich widerrufen: bei Google unter ",
      googleConnections,
      " (Drittanbieter-Apps mit Kontozugriff). Für ein persönliches Microsoft-Konto nutzen Sie ",
      microsoftConsent,
      ". Bei einem Arbeits- oder Schulkonto widerrufen Sie selbst erteilte Berechtigungen in „Meine Apps“ unter ",
      microsoftMyApps,
      ". Für Berechtigungen, die in Ihrem Namen erteilt wurden, wenden Sie sich an die Administration Ihrer Organisation. Sobald Google oder Microsoft die Token von Corely ablehnt, verwendet Corely die Verbindung nicht mehr und bittet um eine neue Anmeldung.",
    ],
    retention: [
      "Bereits synchronisierte Nachrichten und in CRM-Datensätze geteilte E-Mails bleiben nach dem Trennen in Ihrem Workspace. Wenn Sie sie löschen lassen möchten, schreiben Sie an ",
      contact,
      ".",
    ],
  },
  vi: {
    heading: "Hộp thư được kết nối: Gmail và Microsoft 365",
    intro:
      "Trong Corely CRM, thành viên workspace có quyền quản lý tích hợp có thể kết nối hộp thư Gmail hoặc Microsoft 365 bằng cách đăng nhập với Google hoặc Microsoft. Phần này giải thích Corely truy cập dữ liệu nào của tài khoản Google và Microsoft qua kết nối đó và sử dụng dữ liệu ra sao. Phần này chỉ áp dụng cho hộp thư bạn kết nối.",
    accessLead:
      "Khi bạn kết nối hộp thư, Corely yêu cầu các quyền sau và chỉ dùng mỗi quyền theo mô tả:",
    access: [
      {
        label: "Gửi email thay bạn",
        scopes: "Gmail gmail.send, Microsoft Mail.Send",
        text: "Corely gửi các email CRM mà thành viên được cấp quyền trong workspace soạn và gửi trong CRM, từ địa chỉ đã kết nối. Corely không tự gửi email.",
      },
      {
        label: "Đọc email của bạn",
        scopes: "Microsoft Mail.Read, chỉ Microsoft 365",
        text: "Corely đồng bộ email Microsoft 365 vào CRM để thư trả lời của khách hàng hiển thị cùng công việc CRM của bạn. Việc đồng bộ chạy khi một thành viên được cấp quyền bắt đầu. Với mỗi thư, Corely lưu người gửi, người nhận, tiêu đề, thời điểm, mã thư và mã cuộc hội thoại, cùng đoạn xem trước ngắn do Microsoft cung cấp. Corely không tải toàn bộ nội dung thư hoặc tệp đính kèm và chỉ đọc Hộp thư đến. Corely không xin quyền đọc Gmail và không đọc thư trong tài khoản Gmail mà bạn kết nối bằng cách đăng nhập với Google.",
      },
      {
        label: "Địa chỉ email của tài khoản",
        scopes: "openid và email; Microsoft thêm User.Read",
        text: "Corely đọc địa chỉ của tài khoản bạn đăng nhập để đặt tên cho kết nối và kiểm tra rằng lần kết nối lại dùng cùng tài khoản.",
      },
      {
        label: "Mã truy cập và mã làm mới",
        scopes: "Gmail truy cập ngoại tuyến, Microsoft offline_access",
        text: "Google và Microsoft cấp cho Corely các mã (token) để Corely gửi thư, và với Microsoft 365 cả đồng bộ thư, trong phạm vi các quyền này mà bạn không phải đăng nhập lại mỗi lần. Corely lưu các mã, thời điểm hết hạn và các quyền bạn đã cấp.",
      },
    ],
    storage:
      "Corely lưu các mã ở dạng mã hóa (AES-256-GCM) trong cơ sở dữ liệu và chỉ dùng chúng trên máy chủ của Corely để gửi thư và, với Microsoft 365, đồng bộ thư cho hộp thư đó. Thư đã đồng bộ và bản ghi về các email gửi từ CRM nằm trong workspace của bạn. Trong CRM, chỉ thành viên được người quản lý hộp thư phê duyệt mới có thể đọc hoặc gửi thư từ hộp thư đó.",
    sharing:
      "Nội dung của một thư đã đồng bộ hoặc đã gửi chỉ được thêm vào liên hệ, cơ hội bán hàng (deal) hoặc khách hàng tiềm năng (lead) trong CRM khi một thành viên có quyền chọn chia sẻ và xác nhận. Khi đó Corely sao chép tiêu đề và đoạn xem trước vào dòng thời gian hoạt động của bản ghi đó. Khi một email được gửi từ một bản ghi, hoặc khi CRM nhận ra thư trả lời của một người cho email đó, CRM thêm một mục vào dòng thời gian này mà không kèm tiêu đề hay đoạn xem trước. Nếu một email đã có mục như vậy trên một bản ghi, việc chia sẻ email vào bản ghi đó giữ nguyên mục này và không sao chép nội dung nào.",
    ai: "Các tính năng AI của CRM, như phân tích deal, thư theo dõi được soạn sẵn và gợi ý theo dõi của Copilot, có thể dùng dòng thời gian hoạt động của bản ghi. Nếu workspace của bạn dùng các tính năng này trên một bản ghi có email đã chia sẻ, Corely gửi tiêu đề và đoạn xem trước của email đó đến nhà cung cấp mô hình AI mà Corely sử dụng để tạo kết quả của tính năng. Thư chưa được chia sẻ không được đưa vào các tính năng AI.",
    aiProviders:
      "Các tính năng này dùng mô hình AI của OpenAI và Anthropic qua API dành cho doanh nghiệp. Corely không cho phép hai nhà cung cấp này huấn luyện mô hình bằng dữ liệu này. Corely cũng ghi nhật ký các cuộc trò chuyện với Copilot bằng Langfuse, lưu trữ tại EU, để tìm và sửa lỗi. Nhật ký này có thể chứa nội dung mà Copilot lấy từ một email đã chia sẻ.",
    commitmentsLead: "Với dữ liệu Corely nhận từ Google hoặc Microsoft qua hộp thư được kết nối:",
    commitments: [
      "Corely không dùng dữ liệu này cho quảng cáo.",
      "Corely không bán dữ liệu này.",
      "Corely không dùng dữ liệu này để phát triển, cải thiện hoặc huấn luyện các mô hình trí tuệ nhân tạo hay học máy tổng quát.",
      "Nhân viên Corely không đọc dữ liệu này, trừ khi bạn đồng ý (ví dụ khi bạn nhờ hỗ trợ về một thư cụ thể), khi cần cho mục đích bảo mật như điều tra hành vi lạm dụng, hoặc khi pháp luật yêu cầu.",
      "Corely chỉ chia sẻ dữ liệu này với các nhà cung cấp dịch vụ vận hành những tính năng được mô tả ở đây, như nhà cung cấp dịch vụ lưu trữ, AI và ghi nhật ký, hoặc khi pháp luật yêu cầu.",
    ],
    limitedUse: [
      "Việc Corely sử dụng và chuyển thông tin nhận được từ Google API sang bất kỳ ứng dụng nào khác sẽ tuân thủ ",
      { href: googleUserDataPolicyUrl, label: googleLimitedUseStatement.policy },
      ", bao gồm các yêu cầu về Sử dụng giới hạn (Limited Use). Bản tiếng Anh là bản chính thức:",
    ],
    securityHeading: "Corely bảo vệ dữ liệu này như thế nào",
    securityLead:
      "Các biện pháp sau áp dụng cho dữ liệu từ tài khoản Google và Microsoft được kết nối:",
    security: [
      {
        label: "Khi truyền dữ liệu",
        text: "Dữ liệu được mã hóa bằng TLS giữa trình duyệt của bạn và Corely, cũng như giữa Corely với Google, Microsoft và các nhà cung cấp AI và ghi nhật ký. Kết nối đến cơ sở dữ liệu của Corely cũng được mã hóa, và Corely kiểm tra chứng chỉ của máy chủ cơ sở dữ liệu.",
      },
      {
        label: "Khi lưu trữ",
        text: "Cơ sở dữ liệu và các bản sao lưu được nhà cung cấp cơ sở dữ liệu Supabase mã hóa bằng AES-256. Corely mã hóa thêm một lần nữa các mã truy cập và mã làm mới trước khi lưu. Khóa dùng cho việc này được giữ trong một hệ thống quản lý khóa bí mật riêng, không nằm trong cơ sở dữ liệu.",
      },
      {
        label: "Đăng nhập",
        text: "Bạn đăng nhập trên trang của chính Google hoặc Microsoft, nên Corely không bao giờ thấy mật khẩu của bạn. Các mã truy cập và mã làm mới ở lại trên máy chủ của Corely và không được gửi đến trình duyệt của bạn.",
      },
      {
        label: "Quyền truy cập trong Corely",
        text: "Mỗi yêu cầu đều được kiểm tra theo workspace và quyền của bạn. Người quản lý hộp thư quyết định ai được đọc hoặc gửi thư từ hộp thư, và phải phê duyệt lại nếu kết nối thay đổi.",
      },
      {
        label: "Nhật ký hoạt động",
        text: "Corely ghi vào nhật ký kiểm tra khi hộp thư được kết nối hoặc ngắt kết nối, khi quyền truy cập hộp thư thay đổi và khi email được gửi từ hộp thư đó.",
      },
      {
        label: "Quyền truy cập của nhân viên",
        text: "Chỉ nhân viên Corely vận hành dịch vụ mới có thể truy cập hệ thống đang hoạt động, và các giới hạn về việc đọc dữ liệu nêu trên áp dụng cho họ.",
      },
      {
        label: "Sự cố bảo mật",
        text: "Nếu một sự cố bảo mật ảnh hưởng đến dữ liệu của bạn, Corely sẽ điều tra và thông báo cho bạn cùng cơ quan chức năng theo quy định của pháp luật.",
      },
    ],
    revokeHeading: "Ngắt kết nối và thu hồi quyền truy cập",
    revoke: [
      "Để ngắt kết nối hộp thư, mở Cài đặt Email trong Corely CRM và chọn Ngắt kết nối. Corely xóa các mã đã lưu và dừng gửi và đồng bộ cho hộp thư đó. Việc ngắt kết nối không gỡ Corely khỏi tài khoản Google hoặc Microsoft của bạn, vì vậy bạn cũng có thể thu hồi quyền tại đó: với Google tại ",
      googleConnections,
      " (Ứng dụng bên thứ ba có quyền truy cập tài khoản). Với tài khoản Microsoft cá nhân, hãy dùng ",
      microsoftConsent,
      ". Với tài khoản công việc hoặc trường học, hãy thu hồi quyền do bạn cấp trong My Apps tại ",
      microsoftMyApps,
      ", hoặc liên hệ quản trị viên của tổ chức nếu quyền được cấp thay mặt bạn. Khi Google hoặc Microsoft từ chối mã của Corely, Corely ngừng dùng kết nối và yêu cầu đăng nhập lại.",
    ],
    retention: [
      "Thư đã đồng bộ và email đã chia sẻ vào bản ghi CRM vẫn ở trong workspace sau khi bạn ngắt kết nối. Để yêu cầu xóa, hãy gửi email đến ",
      contact,
      ".",
    ],
  },
};
