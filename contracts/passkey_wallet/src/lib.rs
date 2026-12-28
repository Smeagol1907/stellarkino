//! StellarKino passkey cüzdanı.
//!
//! Tarayıcıdaki passkey (WebAuthn, secp256r1) ile çalışan akıllı hesap.
//! Kullanıcı tohum kelime ya da tarayıcı eklentisi tutmaz; işlemi parmak izi
//! veya yüz tanıma ile onaylar. Soroban bu sözleşmenin `__check_auth`
//! fonksiyonunu çağırarak imzayı doğrular.
#![no_std]

use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contract, contracterror, contractimpl, contracttype,
    crypto::Hash,
    Bytes, BytesN, Env, Vec,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// clientDataJSON çok uzun ya da boş.
    BadClientData = 1,
    /// clientDataJSON içinde "type":"webauthn.get" yok.
    WrongType = 2,
    /// clientDataJSON içindeki challenge, imzalanan işlemle eşleşmiyor.
    ChallengeMismatch = 3,
    /// authenticatorData kısa ya da kullanıcı varlık bayrağı (UP) kapalı.
    UserNotPresent = 4,
}

/// Tarayıcının `navigator.credentials.get` çağrısından dönen parçalar.
/// `signature` DER değil, 64 baytlık ham (r || s) biçimidir ve s düşük
/// yarıya çekilmiştir (low-S). Ön yüz bu dönüşümü yapar.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Signature {
    pub authenticator_data: Bytes,
    pub client_data_json: Bytes,
    pub signature: BytesN<64>,
}

#[contracttype]
enum DataKey {
    PublicKey,
}

const MAX_CLIENT_DATA: usize = 1024;
const CHALLENGE_LEN: usize = 43; // base64url(32 bayt), dolgusuz
const TTL_THRESHOLD: u32 = 17_280 * 7; // yaklaşık 7 gün
const TTL_EXTEND: u32 = 17_280 * 30; // yaklaşık 30 gün

#[contract]
pub struct PasskeyWallet;

#[contractimpl]
impl PasskeyWallet {
    /// `public_key`: SEC-1 sıkıştırılmamış secp256r1 anahtarı (0x04 || X || Y).
    pub fn __constructor(env: Env, public_key: BytesN<65>) {
        env.storage().instance().set(&DataKey::PublicKey, &public_key);
        env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
    }

    pub fn public_key(env: Env) -> BytesN<65> {
        env.storage().instance().get(&DataKey::PublicKey).unwrap()
    }
}

#[contractimpl]
impl CustomAccountInterface for PasskeyWallet {
    type Signature = Signature;
    type Error = Error;

    #[allow(non_snake_case)]
    fn __check_auth(
        env: Env,
        signature_payload: Hash<32>,
        signature: Signature,
        _auth_contexts: Vec<Context>,
    ) -> Result<(), Error> {
        // 1) authenticatorData: en az 37 bayt, 33. bayt bayraklar, bit 0 = UP.
        if signature.authenticator_data.len() < 37 {
            return Err(Error::UserNotPresent);
        }
        let flags = signature.authenticator_data.get(32).unwrap_or(0);
        if flags & 0x01 == 0 {
            return Err(Error::UserNotPresent);
        }

        // 2) clientDataJSON: tür ve challenge kontrolü.
        let n = signature.client_data_json.len() as usize;
        if n == 0 || n > MAX_CLIENT_DATA {
            return Err(Error::BadClientData);
        }
        let mut buf = [0u8; MAX_CLIENT_DATA];
        signature.client_data_json.copy_into_slice(&mut buf[..n]);
        let cd = &buf[..n];

        if find(cd, b"\"type\":\"webauthn.get\"").is_none() {
            return Err(Error::WrongType);
        }

        let expected = base64url_32(&signature_payload.to_array());
        let key = b"\"challenge\":\"";
        let start = match find(cd, key) {
            Some(i) => i + key.len(),
            None => return Err(Error::ChallengeMismatch),
        };
        if start + CHALLENGE_LEN + 1 > n
            || cd[start..start + CHALLENGE_LEN] != expected
            || cd[start + CHALLENGE_LEN] != b'"'
        {
            return Err(Error::ChallengeMismatch);
        }

        // 3) İmzalanan özet: sha256(authenticatorData || sha256(clientDataJSON)).
        let client_hash = env.crypto().sha256(&signature.client_data_json);
        let mut msg = signature.authenticator_data.clone();
        msg.extend_from_array(&client_hash.to_array());
        let digest = env.crypto().sha256(&msg);

        // 4) secp256r1 doğrulaması. Geçersiz imzada host işlemi durdurur.
        let pk: BytesN<65> = env.storage().instance().get(&DataKey::PublicKey).unwrap();
        env.crypto().secp256r1_verify(&pk, &digest, &signature.signature);

        env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
        Ok(())
    }
}

fn find(hay: &[u8], needle: &[u8]) -> Option<usize> {
    if needle.len() > hay.len() {
        return None;
    }
    (0..=hay.len() - needle.len()).find(|&i| &hay[i..i + needle.len()] == needle)
}

/// 32 baytı dolgusuz base64url metnine çevirir (43 karakter).
fn base64url_32(input: &[u8; 32]) -> [u8; CHALLENGE_LEN] {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = [0u8; CHALLENGE_LEN];
    let mut o = 0;
    let mut i = 0;
    while i + 3 <= 30 {
        let v = ((input[i] as u32) << 16) | ((input[i + 1] as u32) << 8) | input[i + 2] as u32;
        out[o] = T[(v >> 18) as usize & 63];
        out[o + 1] = T[(v >> 12) as usize & 63];
        out[o + 2] = T[(v >> 6) as usize & 63];
        out[o + 3] = T[v as usize & 63];
        o += 4;
        i += 3;
    }
    // kalan 2 bayt -> 3 karakter
    let v = ((input[30] as u32) << 16) | ((input[31] as u32) << 8);
    out[o] = T[(v >> 18) as usize & 63];
    out[o + 1] = T[(v >> 12) as usize & 63];
    out[o + 2] = T[(v >> 6) as usize & 63];
    out
}

#[cfg(test)]
mod test;
