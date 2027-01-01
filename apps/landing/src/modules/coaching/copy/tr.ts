import type { CoachingCopy } from "../coaching-copy";

const copy: CoachingCopy = {
  meta: {
    title: "Koçlar için Corely — Ödendi, imzalandı, hazırlandı.",
    description:
      "Görüşmeden önce ödenmiş, imzalanmış ve hazırlanmış koçluk seansları. Stripe ile rezervasyon, sözleşme imzası, hazırlık ve değerlendirme formları ve her danışan için tek bir kayıt.",
  },
  hero: {
    eyebrow: "Koçlar için Corely",
    titleLine1: "Ödendi, imzalandı, hazırlandı.",
    titleLine2: "Siz buluşmadan önce.",
    lead: "Danışanınız rezervasyon yapıp öder, sözleşmeyi imzalar ve hazırlığı tamamlar. Siz bağlamı bilerek gelirsiniz. Değerlendirme kendiliğinden gönderilir ve her belge danışanın kaydında kalır.",
    primaryCta: "Erken erişim isteyin",
    secondaryCta: "Akışı görün",
    audience:
      "Danışanlarıyla tek seanslarda veya uzun programlarda çalışan koçlar, danışmanlar ve uzmanlar için.",
  },
  preview: {
    label: "Örnek koçluk süreci, gerçek bir ürün ekran görüntüsü değildir",
    kicker: "Koçluk süreci",
    title: "Liderlik koçluğu · 1. seans",
    time: "Perşembe, 10:00 · 60 dakika",
    status: "Seansa hazır",
    timeline: [
      "Stripe ile ödendi",
      "Sözleşme imzalandı",
      "Hazırlık gönderildi",
      "Toplantı bağlantısı gönderildi",
      "Değerlendirme seanstan 20 dk sonra",
    ],
    done: "tamamlandı",
    next: "sırada",
    aiLead: "Başlamadan önce:",
    aiText: "danışan yetki devri üzerinde çalışmak istiyor ve geçen aydan bir sözünü hatırlattı.",
    caption: "Örnek amaçlıdır. İsimler ve saatler temsilidir.",
  },
  workflow: {
    eyebrow: "Rezervasyondan değerlendirmeye tek akış",
    titleLine1: "Bir seansın etrafındaki işler,",
    titleLine2: "doğru sırayla halledilir.",
    body: [
      "Her adım bir öncekini bekler. Ödeme ve imzadan önce toplantı bağlantısı yok. Sözleşme imzalanmadan tarih kesinleşmez.",
      "Sözleşmeyi, formları, zamanlamaları ve toplantı bağlantısını bir kez seçin. Corely her rezervasyonda aynı sırayı uygular.",
    ],
    stepLabel: "Adım {n}",
    steps: [
      {
        title: "Danışan rezervasyon yapar ve öder.",
        description:
          "Danışan boş bir saat seçer ve Stripe Checkout ile öder. Rezervasyon tamamlanırken saat tutulur, böylece iki kişi aynı seansı alamaz.",
        detail: "Rezervasyon · Stripe Checkout",
      },
      {
        title: "Fatura ve sözleşme gelir.",
        description:
          "Ödeme faturayı düzenler ve sözleşmenizi imzaya gönderir. Seans ancak danışan imzaladıktan sonra onaylanır. İmza süresi dolarsa saat serbest bırakılır ve ödeme iade edilir.",
        detail: "Faturalar · Corely Sign",
      },
      {
        title: "Hazırlık zamanında gelir.",
        description:
          "Hazırlık formunuz seçtiğiniz zamanda, örneğin bir gün önce gönderilir. Yanıtlar atanmış koç için PDF olarak kaydedilir.",
        detail: "Sizin sorularınız · Sizin zamanlamanız",
      },
      {
        title: "Toplantı bağlantısı en son gelir.",
        description:
          "Ödendi, imzalandı ve hazırlandı: form gönderildiğinde danışan çevrim içi toplantının bağlantısını alır.",
        detail: "Toplantı bağlantınız",
      },
      {
        title: "Değerlendirme seansı izler.",
        description:
          "Seansı tamamlandı olarak işaretleyin ve özel bir not alın. Değerlendirme formu belirlediğiniz süreden sonra, örneğin 20 dakika sonra gönderilir.",
        detail: "Özel notlar · Ayarlanabilir süre",
      },
      {
        title: "Her şey danışanla kalır.",
        description:
          "Her danışanın CRM'de atanmış koçun görebildiği tek bir koçluk kaydı vardır. Danışan faturayı, imzalı sözleşmeyi, hazırlığı ve değerlendirmeyi tek bir PDF paketi olarak indirebilir.",
        detail: "CRM kaydı · PDF paketi",
      },
    ],
  },
  privacy: {
    eyebrow: "Danışan güveni için tasarlandı",
    title: "Varsayılan olarak gizli.",
    items: [
      {
        title: "Yalnızca atanmış koç.",
        description:
          "Bir danışanın koçluk geçmişi, hazırlık ve değerlendirme yanıtları çalışma alanınızla ve o danışana atanmış koçla sınırlıdır.",
      },
      {
        title: "Kayda dayanan yapay zekâ.",
        description:
          "Bir danışanın neyi konuştuğunun veya neye söz verdiğinin özetini isteyin. Özet yalnızca o sürece bağlı belgeleri ve yalnızca yetkili bir koç için okur.",
      },
    ],
  },
  requested: {
    eyebrow: "Koçlarla birlikte şekilleniyor",
    title: "Tek bir seansın ötesinde.",
    body: "Bu üç özelliği koçlar istedi. Aynı koçluk akışı üzerine kuruludur ve hangilerini kullanacağınızı siz seçersiniz.",
    items: [
      {
        title: "Çok seanslı programlar",
        description:
          "Tek ödeme ve tek sözleşme, 52 seansa kadar bir programı kapsar. İmzadan sonra seanslar, bir ila dört haftada bir aynı saate ayarlanır. Hazırlık ve değerlendirme her seans için tekrarlanır.",
      },
      {
        title: "Danışanlarınız için yapay zekâ",
        description:
          "Danışanlar kendi koçluk geçmişleri hakkında soru sorabilir. Yanıtlar yalnızca seans tarihlerini ve kendi form yanıtlarını kullanır ve hangi seanslardan geldiğini belirtir. Özel notlarınız hiçbir zaman dahil edilmez.",
      },
      {
        title: "Topluluk çevirileri",
        description:
          "Bir bağlantı paylaşın; topluluğunuz koçluk ekranları ve danışan sayfaları için çeviri önersin. Siz onaylayana kadar çalışma alanınızda hiçbir şey görünmez.",
      },
    ],
  },
  faq: {
    title: "Koçların sorduğu sorular.",
    items: [
      [
        "Bugün kullanılabilir mi?",
        "Koçluk akışı geliştirildi ve ilk koçlar için hazırlanıyor. Erken erişim isteyin; Stripe hesabınız, sözleşme şablonunuz ve formlarınız dahil olmak üzere kurulumu sizinle birlikte yapalım.",
      ],
      [
        "Hangi diller destekleniyor?",
        "Bu sayfa ve Corely uygulamasının arayüzü on dilde sunuluyor. Bazı koçluk ekranları henüz tam olarak çevrilmedi; bunları topluluğunuzla birlikte kendi çalışma alanınız için tamamlayabilirsiniz. Teklif adları ve form metinleri her dil için ayrı yazılabilir.",
      ],
      [
        "Bir danışanın belgelerini kim görebilir?",
        "Koçluk kaydı çalışma alanınızla ve atanmış koçla sınırlıdır. Özel seans notları koçta kalır ve danışanın indirme paketine dahil edilmez.",
      ],
      [
        "Corely'nin muhasebe uygulamalarına ihtiyacım var mı?",
        "Hayır. Faturalar rezervasyonun bir parçası olarak düzenlenir, diğer finans uygulamaları isteğe bağlıdır. Koçlukla başlayın ve işiniz gerektirdiğinde başka uygulamalar ekleyin.",
      ],
      [
        "Ekip tek bir yerden çalışabilir mi?",
        "Evet. Koçlar tek bir çalışma alanını ve CRM'i paylaşır, her danışanın koçluk geçmişi ise atanmış koçta kalır.",
      ],
    ],
  },
  closing: {
    title: "Zamanınızı koçluğa ayırın.",
    body: "Bugün nasıl çalıştığınızı anlatın. İlk koçluk akışını sizinle birlikte kuralım.",
    cta: "Erken erişim isteyin",
  },
};

export default copy;
