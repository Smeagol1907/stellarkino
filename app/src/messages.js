// Sunucu mesajlarının çevirileri. Kod içinde mesajlar Türkçe yazılır,
// yanıt gönderilmeden önce kullanıcının seçtiği dile çevrilir.
export const LANGS = ["tr", "en", "de", "fr"];

// Tarayıcının "x-lang" başlığı (sitedeki dil menüsü) önceliklidir,
// yoksa Accept-Language, o da yoksa İngilizce.
export function pickLang(request) {
  const x = (request.headers.get("x-lang") || "").toLowerCase();
  if (LANGS.includes(x)) return x;
  const al = (request.headers.get("accept-language") || "").toLowerCase();
  for (const part of al.split(",")) {
    const code = part.trim().slice(0, 2);
    if (LANGS.includes(code)) return code;
  }
  return "en";
}

// Sabit mesajlar: Türkçe metin -> [en, de, fr]
const FIXED = {
  "Sunucuda bir sorun oldu, biraz sonra tekrar deneyin.": [
    "Something went wrong on the server. Please try again shortly.",
    "Auf dem Server ist ein Fehler aufgetreten. Bitte versuche es gleich noch einmal.",
    "Un problème est survenu sur le serveur. Réessaie dans un instant.",
  ],
  "Çok fazla istek geldi, bir dakika sonra tekrar deneyin.": [
    "Too many requests. Please try again in a minute.",
    "Zu viele Anfragen. Bitte versuche es in einer Minute erneut.",
    "Trop de requêtes. Réessaie dans une minute.",
  ],
  "Bugünlük işlem sınırına ulaşıldı, yarın tekrar deneyin.": [
    "The daily limit has been reached. Please try again tomorrow.",
    "Das Tageslimit ist erreicht. Bitte versuche es morgen erneut.",
    "La limite quotidienne est atteinte. Réessaie demain.",
  ],
  "İzin verilmeyen köken.": ["Origin not allowed.", "Herkunft nicht erlaubt.", "Origine non autorisée."],
  "JSON bekleniyordu.": ["JSON was expected.", "JSON wurde erwartet.", "JSON attendu."],
  "İstek çok büyük.": ["Request is too large.", "Anfrage ist zu groß.", "Requête trop volumineuse."],
  "JSON okunamadı.": ["Could not read the JSON.", "JSON konnte nicht gelesen werden.", "Impossible de lire le JSON."],
  "Geçersiz istek.": ["Invalid request.", "Ungültige Anfrage.", "Requête invalide."],
  "Yöntem desteklenmiyor.": ["Method not supported.", "Methode nicht unterstützt.", "Méthode non prise en charge."],
  "Bulunamadı.": ["Not found.", "Nicht gefunden.", "Introuvable."],
  "Cüzdan adresi geçersiz.": ["Invalid wallet address.", "Ungültige Wallet-Adresse.", "Adresse de portefeuille invalide."],
  "Oda numarası geçersiz.": ["Invalid room number.", "Ungültige Raumnummer.", "Numéro de salle invalide."],
  "Yalnızca USDC ve EURC kullanılabilir.": [
    "Only USDC and EURC can be used.",
    "Nur USDC und EURC sind möglich.",
    "Seuls USDC et EURC sont acceptés.",
  ],
  "Açık anahtar geçerli bir P-256 noktası değil.": [
    "The public key is not a valid P-256 point.",
    "Der öffentliche Schlüssel ist kein gültiger P-256-Punkt.",
    "La clé publique n'est pas un point P-256 valide.",
  ],
  "Bu passkey başka bir anahtarla kayıtlı.": [
    "This passkey is registered with a different key.",
    "Dieser Passkey ist mit einem anderen Schlüssel registriert.",
    "Cette passkey est enregistrée avec une autre clé.",
  ],
  "Bu passkey ile açılmış bir hesap yok. Önce Passkey ile hesap aç düğmesini kullanın.": [
    "There is no account for this passkey yet. Use Sign up with a passkey first.",
    "Für diesen Passkey gibt es noch kein Konto. Nutze zuerst „Mit Passkey registrieren“.",
    "Aucun compte n'existe pour cette passkey. Utilise d'abord « Créer un compte avec une passkey ».",
  ],
  "Bilet kasası bulunamadı.": ["Ticket vault not found.", "Ticket-Tresor nicht gefunden.", "Coffre à billets introuvable."],
  "Gösterim zamanı en az 1 dakika, en çok 30 gün sonra olmalı.": [
    "Showtime must be between 1 minute and 30 days from now.",
    "Die Vorstellung muss zwischen 1 Minute und 30 Tagen in der Zukunft liegen.",
    "La séance doit avoir lieu entre 1 minute et 30 jours à partir de maintenant.",
  ],
  "Koltuk sayısı geçersiz.": ["Invalid number of seats.", "Ungültige Anzahl an Plätzen.", "Nombre de places invalide."],
  "Bilinmeyen işlem.": ["Unknown action.", "Unbekannte Aktion.", "Action inconnue."],
  "Bu işlem cüzdanınızın imzasını gerektirmiyor ya da izin verilmeyen bir şey içeriyor.": [
    "This transaction does not need your wallet's signature or contains something that is not allowed.",
    "Diese Transaktion braucht keine Signatur deiner Wallet oder enthält etwas Unerlaubtes.",
    "Cette transaction ne demande pas la signature de ton portefeuille ou contient quelque chose de non autorisé.",
  ],
  "İşlem süresi doldu, lütfen tekrar deneyin.": [
    "The transaction expired. Please try again.",
    "Die Transaktion ist abgelaufen. Bitte versuche es erneut.",
    "La transaction a expiré. Réessaie.",
  ],
  "Passkey imzası bu işlemle eşleşmiyor.": [
    "The passkey signature does not match this transaction.",
    "Die Passkey-Signatur passt nicht zu dieser Transaktion.",
    "La signature de la passkey ne correspond pas à cette transaction.",
  ],
  "Bu cüzdan deneme USDC'sini zaten aldı.": [
    "This wallet already received its test USDC.",
    "Diese Wallet hat ihre Test-USDC bereits erhalten.",
    "Ce portefeuille a déjà reçu ses USDC de test.",
  ],
  "Bu bağlantının bugünkü deneme USDC'si hakkı doldu, yarın tekrar deneyin.": [
    "This connection has used up its test USDC for today. Please try again tomorrow.",
    "Für diese Verbindung sind die Test-USDC für heute aufgebraucht. Bitte versuche es morgen erneut.",
    "Cette connexion a épuisé ses USDC de test pour aujourd'hui. Réessaie demain.",
  ],
  "Önce cüzdanınızı oluşturun.": [
    "Create your wallet first.",
    "Erstelle zuerst deine Wallet.",
    "Crée d'abord ton portefeuille.",
  ],
  "Bu işlem beklenmeyen bir imza istiyor.": [
    "This transaction asks for an unexpected signature.",
    "Diese Transaktion verlangt eine unerwartete Signatur.",
    "Cette transaction demande une signature inattendue.",
  ],
  "İşlem ücreti beklenenden yüksek çıktı.": [
    "The network fee came out higher than expected.",
    "Die Netzwerkgebühr ist höher als erwartet.",
    "Les frais de réseau sont plus élevés que prévu.",
  ],
  "İşlem ağa gönderilemedi.": [
    "The transaction could not be sent to the network.",
    "Die Transaktion konnte nicht an das Netzwerk gesendet werden.",
    "La transaction n'a pas pu être envoyée au réseau.",
  ],
  "İşlem ağda başarısız oldu.": [
    "The transaction failed on the network.",
    "Die Transaktion ist im Netzwerk fehlgeschlagen.",
    "La transaction a échoué sur le réseau.",
  ],
  "Ağ meşgul, biraz sonra tekrar deneyin.": [
    "The network is busy. Please try again shortly.",
    "Das Netzwerk ist ausgelastet. Bitte versuche es gleich noch einmal.",
    "Le réseau est occupé. Réessaie dans un instant.",
  ],
  // kontrat hataları
  "Platform payı çok yüksek.": ["Platform fee is too high.", "Plattformgebühr ist zu hoch.", "Les frais de plateforme sont trop élevés."],
  "Bu token kabul edilmiyor.": ["This token is not accepted.", "Dieser Token wird nicht akzeptiert.", "Ce jeton n'est pas accepté."],
  "Bilet fiyatı geçersiz.": ["Invalid ticket price.", "Ungültiger Ticketpreis.", "Prix du billet invalide."],
  "Tutar geçersiz.": ["Invalid amount.", "Ungültiger Betrag.", "Montant invalide."],
  "Gösterim zamanı geçmişte.": ["Showtime is in the past.", "Die Vorstellung liegt in der Vergangenheit.", "La séance est déjà passée."],
  "Oda bulunamadı.": ["Room not found.", "Raum nicht gefunden.", "Salle introuvable."],
  "Oda iptal edilmiş.": ["The room was cancelled.", "Der Raum wurde abgesagt.", "La salle a été annulée."],
  "Oda dolu.": ["The room is full.", "Der Raum ist voll.", "La salle est complète."],
  "Bu odaya zaten biletiniz var.": [
    "You already have a ticket for this room.",
    "Du hast bereits ein Ticket für diesen Raum.",
    "Tu as déjà un billet pour cette salle.",
  ],
  "Bu odaya biletiniz yok.": [
    "You don't have a ticket for this room.",
    "Du hast kein Ticket für diesen Raum.",
    "Tu n'as pas de billet pour cette salle.",
  ],
  "İade süresi kapandı.": ["The refund window has closed.", "Die Rückerstattungsfrist ist abgelaufen.", "Le délai de remboursement est passé."],
  "Gösterim henüz başlamadı.": ["The show hasn't started yet.", "Die Vorstellung hat noch nicht begonnen.", "La séance n'a pas encore commencé."],
  "Kazanç zaten çekildi.": ["Earnings were already withdrawn.", "Die Einnahmen wurden bereits abgehoben.", "Les gains ont déjà été retirés."],
  "Hesaplama taşması.": ["Calculation overflow.", "Rechenüberlauf.", "Dépassement de calcul."],
  "Deneme USDC'si şu an bitti, biraz sonra tekrar deneyin.": [
    "Test USDC has run out for now. Please try again later.",
    "Test-USDC sind gerade aufgebraucht. Bitte versuche es später erneut.",
    "Les USDC de test sont épuisés pour le moment. Réessaie plus tard.",
  ],
  "Alıcı hesap bu para birimini henüz kabul etmiyor. Kısa süre sonra tekrar deneyin.": [
    "The receiving account can't accept this currency yet. Please try again shortly.",
    "Das Empfängerkonto kann diese Währung noch nicht annehmen. Bitte versuche es in Kürze erneut.",
    "Le compte destinataire n'accepte pas encore cette devise. Réessaie dans un instant.",
  ],
  "Bu bağlantıdan bugün çok fazla hesap açıldı, yarın tekrar deneyin.": [
    "Too many accounts were created from this connection today. Please try again tomorrow.",
    "Über diese Verbindung wurden heute zu viele Konten erstellt. Bitte versuche es morgen erneut.",
    "Trop de comptes ont été créés depuis cette connexion aujourd'hui. Réessaie demain.",
  ],
  "Passkey imzası bu cüzdanla eşleşmiyor.": [
    "The passkey signature does not match this wallet.",
    "Die Passkey-Signatur passt nicht zu dieser Wallet.",
    "La signature de la passkey ne correspond pas à ce portefeuille.",
  ],
  "Bu odayı yalnızca sahibi kapatabilir.": ["Only the host can close this room.", "Nur der Gastgeber kann diesen Raum schließen.", "Seul l'hôte peut fermer cette salle."],
  "Önce kazancını çek ya da odayı iptal et.": [
    "Withdraw your earnings or cancel the room first.",
    "Hebe zuerst deine Einnahmen ab oder sage den Raum ab.",
    "Retire d'abord tes gains ou annule la salle.",
  ],
  "Bu gösterim sona erdi.": ["This showing has ended.", "Diese Vorstellung ist beendet.", "Cette séance est terminée."],
  "Bakiyeniz yetmiyor.": ["Your balance is too low.", "Dein Guthaben reicht nicht aus.", "Ton solde est insuffisant."],
  "İşlem şu an yapılamıyor.": [
    "This action can't be done right now.",
    "Diese Aktion ist gerade nicht möglich.",
    "Cette action est impossible pour le moment.",
  ],
};

const FIELD = {
  "YouTube linki": ["The YouTube link", "Der YouTube-Link", "Le lien YouTube"],
  "Kimlik": ["Credential ID", "Anmelde-ID", "Identifiant"],
  "Açık anahtar": ["Public key", "Öffentlicher Schlüssel", "Clé publique"],
  "İmza": ["Signature", "Signatur", "Signature"],
};
const field = (name, i) => (FIELD[name] ? FIELD[name][i] : name);

// Değişken içeren mesajlar: [desen, (eşleşme, dil sırası) => metin]
const PATTERNS = [
  [/^(.+) okunamadı\.$/, (m, i) => [`${field(m[1], i)} could not be read.`, `${field(m[1], i)} konnte nicht gelesen werden.`, `${field(m[1], i)} illisible.`][i]],
  [/^(.+) uzunluğu geçersiz\.$/, (m, i) => [`${field(m[1], i)} has an invalid length.`, `${field(m[1], i)} hat eine ungültige Länge.`, `${field(m[1], i)} : longueur invalide.`][i]],
  [/^Bilet fiyatı 0 ile (\d+) arasında olmalı\.$/, (m, i) => [`Ticket price must be between 0 and ${m[1]}.`, `Der Ticketpreis muss zwischen 0 und ${m[1]} liegen.`, `Le prix du billet doit être compris entre 0 et ${m[1]}.`][i]],
  [/^Bahşiş 0 ile (\d+) arasında olmalı\.$/, (m, i) => [`Tip must be between 0 and ${m[1]}.`, `Das Trinkgeld muss zwischen 0 und ${m[1]} liegen.`, `Le pourboire doit être compris entre 0 et ${m[1]}.`][i]],
  [/^İşlem gönderildi ama onayı gecikti\. İşlem kodu: (\w+)$/, (m, i) => [`The transaction was sent but confirmation is delayed. Transaction hash: ${m[1]}`, `Die Transaktion wurde gesendet, die Bestätigung verzögert sich. Transaktions-Hash: ${m[1]}`, `La transaction a été envoyée mais la confirmation tarde. Hash de transaction : ${m[1]}`][i]],
  // işlem özetleri (passkey onayından önce gösterilir)
  [/^Oda kur: (.+)$/, (m, i) => [`Create room: ${m[1]}`, `Raum erstellen: ${m[1]}`, `Créer une salle : ${m[1]}`][i]],
  [/^Bilet al: oda (\d+)$/, (m, i) => [`Buy ticket: room ${m[1]}`, `Ticket kaufen: Raum ${m[1]}`, `Acheter un billet : salle ${m[1]}`][i]],
  [/^İade al: oda (\d+)$/, (m, i) => [`Get refund: room ${m[1]}`, `Rückerstattung: Raum ${m[1]}`, `Se faire rembourser : salle ${m[1]}`][i]],
  [/^Kazancı çek: oda (\d+)$/, (m, i) => [`Withdraw earnings: room ${m[1]}`, `Einnahmen abheben: Raum ${m[1]}`, `Retirer les gains : salle ${m[1]}`][i]],
  [/^Odayı iptal et: oda (\d+)$/, (m, i) => [`Cancel room: room ${m[1]}`, `Raum absagen: Raum ${m[1]}`, `Annuler la salle : salle ${m[1]}`][i]],
  [/^Bahşiş: (.+)$/, (m, i) => [`Tip: ${m[1]}`, `Trinkgeld: ${m[1]}`, `Pourboire : ${m[1]}`][i]],
];

export function translate(msg, lang) {
  if (lang === "tr" || typeof msg !== "string") return msg;
  const i = LANGS.indexOf(lang) - 1;
  if (i < 0) return msg;
  if (FIXED[msg]) return FIXED[msg][i];
  for (const [re, fn] of PATTERNS) {
    const m = re.exec(msg);
    if (m) return fn(m, i);
  }
  return msg;
}

export const _all = { FIXED, PATTERNS, FIELD };
