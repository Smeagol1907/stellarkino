extern crate std;
use std::format;
use std::string::String;
use std::vec::Vec as StdVec;

use super::*;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use p256::ecdsa::{signature::Signer, Signature as P256Sig, SigningKey};
use p256::elliptic_curve::{bigint::Encoding, Curve};
use rand_core::OsRng;
use sha2::{Digest, Sha256};
use soroban_sdk::{testutils::BytesN as _, Address, IntoVal};

struct Kur {
    env: Env,
    wallet: Address,
    sk: SigningKey,
}

fn kur() -> Kur {
    let env = Env::default();
    let sk = SigningKey::random(&mut OsRng);
    let pk = sk.verifying_key().to_encoded_point(false);
    let pk_arr: [u8; 65] = pk.as_bytes().try_into().unwrap();
    let wallet = env.register(PasskeyWallet, (BytesN::from_array(&env, &pk_arr),));
    Kur { env, wallet, sk }
}

fn auth_data(flags: u8) -> StdVec<u8> {
    let mut v = Sha256::digest(b"stellarkino.example").to_vec();
    v.push(flags);
    v.extend_from_slice(&[0, 0, 0, 7]);
    v
}

fn client_data(kind: &str, payload: &[u8; 32]) -> String {
    format!(
        "{{\"type\":\"{}\",\"challenge\":\"{}\",\"origin\":\"https://stellarkino.example\",\"crossOrigin\":false}}",
        kind,
        URL_SAFE_NO_PAD.encode(payload)
    )
}

/// Tarayıcının yaptığı gibi imzalar: sha256(authData || sha256(clientData)).
fn imzala(sk: &SigningKey, ad: &[u8], cd: &[u8]) -> [u8; 64] {
    let mut msg = ad.to_vec();
    msg.extend_from_slice(&Sha256::digest(cd));
    let sig: P256Sig = sk.sign(&msg);
    let sig = sig.normalize_s().unwrap_or(sig);
    sig.to_bytes().into()
}

fn imza(env: &Env, ad: &[u8], cd: &[u8], sig: [u8; 64]) -> Signature {
    Signature {
        authenticator_data: Bytes::from_slice(env, ad),
        client_data_json: Bytes::from_slice(env, cd),
        signature: BytesN::from_array(env, &sig),
    }
}

fn dene(k: &Kur, payload: &BytesN<32>, s: Signature) -> Result<(), Result<Error, soroban_sdk::InvokeError>> {
    k.env.try_invoke_contract_check_auth::<Error>(
        &k.wallet,
        payload,
        s.into_val(&k.env),
        &soroban_sdk::Vec::new(&k.env),
    )
}

fn rastgele(env: &Env) -> BytesN<32> {
    BytesN::<32>::random(env)
}

#[test]
fn gecerli_passkey_imzasi_kabul_edilir() {
    let k = kur();
    let p = rastgele(&k.env);
    let ad = auth_data(0x05);
    let cd = client_data("webauthn.get", &p.to_array());
    let sig = imzala(&k.sk, &ad, cd.as_bytes());
    assert_eq!(dene(&k, &p, imza(&k.env, &ad, cd.as_bytes(), sig)), Ok(()));
}

#[test]
fn baska_islem_icin_imza_reddedilir() {
    let k = kur();
    let p = rastgele(&k.env);
    let baska = rastgele(&k.env);
    let ad = auth_data(0x05);
    let cd = client_data("webauthn.get", &baska.to_array());
    let sig = imzala(&k.sk, &ad, cd.as_bytes());
    assert_eq!(
        dene(&k, &p, imza(&k.env, &ad, cd.as_bytes(), sig)),
        Err(Ok(Error::ChallengeMismatch))
    );
}

#[test]
fn kayit_turu_imza_reddedilir() {
    let k = kur();
    let p = rastgele(&k.env);
    let ad = auth_data(0x05);
    let cd = client_data("webauthn.create", &p.to_array());
    let sig = imzala(&k.sk, &ad, cd.as_bytes());
    assert_eq!(
        dene(&k, &p, imza(&k.env, &ad, cd.as_bytes(), sig)),
        Err(Ok(Error::WrongType))
    );
}

#[test]
fn kullanici_yoksa_reddedilir() {
    let k = kur();
    let p = rastgele(&k.env);
    let ad = auth_data(0x04);
    let cd = client_data("webauthn.get", &p.to_array());
    let sig = imzala(&k.sk, &ad, cd.as_bytes());
    assert_eq!(
        dene(&k, &p, imza(&k.env, &ad, cd.as_bytes(), sig)),
        Err(Ok(Error::UserNotPresent))
    );
}

#[test]
fn kisa_authenticator_data_reddedilir() {
    let k = kur();
    let p = rastgele(&k.env);
    let ad = [0x05u8; 10];
    let cd = client_data("webauthn.get", &p.to_array());
    let sig = imzala(&k.sk, &ad, cd.as_bytes());
    assert_eq!(
        dene(&k, &p, imza(&k.env, &ad, cd.as_bytes(), sig)),
        Err(Ok(Error::UserNotPresent))
    );
}

#[test]
fn degistirilmis_veri_reddedilir() {
    let k = kur();
    let p = rastgele(&k.env);
    let ad = auth_data(0x05);
    let cd = client_data("webauthn.get", &p.to_array());
    let sig = imzala(&k.sk, &ad, cd.as_bytes());
    let mut ad2 = ad.clone();
    ad2[36] = 99; // imza sayacı değişti
    assert!(dene(&k, &p, imza(&k.env, &ad2, cd.as_bytes(), sig)).is_err());
}

#[test]
fn baska_anahtarin_imzasi_reddedilir() {
    let k = kur();
    let yabanci = SigningKey::random(&mut OsRng);
    let p = rastgele(&k.env);
    let ad = auth_data(0x05);
    let cd = client_data("webauthn.get", &p.to_array());
    let sig = imzala(&yabanci, &ad, cd.as_bytes());
    assert!(dene(&k, &p, imza(&k.env, &ad, cd.as_bytes(), sig)).is_err());
}

#[test]
fn yuksek_s_imzasi_reddedilir() {
    let k = kur();
    let p = rastgele(&k.env);
    let ad = auth_data(0x05);
    let cd = client_data("webauthn.get", &p.to_array());
    let sig = imzala(&k.sk, &ad, cd.as_bytes());
    // s -> n - s (aynı imzanın yüksek-S hali)
    let n = p256::NistP256::ORDER.to_be_bytes();
    let mut s = [0u8; 32];
    let mut borrow = 0i16;
    for i in (0..32).rev() {
        let d = n[i] as i16 - sig[32 + i] as i16 - borrow;
        if d < 0 {
            s[i] = (d + 256) as u8;
            borrow = 1;
        } else {
            s[i] = d as u8;
            borrow = 0;
        }
    }
    let mut high = sig;
    high[32..].copy_from_slice(&s);
    assert!(dene(&k, &p, imza(&k.env, &ad, cd.as_bytes(), high)).is_err());
}

#[test]
fn cok_uzun_client_data_reddedilir() {
    let k = kur();
    let p = rastgele(&k.env);
    let ad = auth_data(0x05);
    let mut cd = client_data("webauthn.get", &p.to_array());
    cd.push_str(&"x".repeat(1100));
    let sig = imzala(&k.sk, &ad, cd.as_bytes());
    assert_eq!(
        dene(&k, &p, imza(&k.env, &ad, cd.as_bytes(), sig)),
        Err(Ok(Error::BadClientData))
    );
}

#[test]
fn challenge_ardinda_tirnak_olmali() {
    let k = kur();
    let p = rastgele(&k.env);
    let ad = auth_data(0x05);
    // challenge sonuna fazladan karakter eklenmiş
    let cd = format!(
        "{{\"type\":\"webauthn.get\",\"challenge\":\"{}A\",\"origin\":\"x\"}}",
        URL_SAFE_NO_PAD.encode(p.to_array())
    );
    let sig = imzala(&k.sk, &ad, cd.as_bytes());
    assert_eq!(
        dene(&k, &p, imza(&k.env, &ad, cd.as_bytes(), sig)),
        Err(Ok(Error::ChallengeMismatch))
    );
}

#[test]
fn base64url_kodlayici_dogru() {
    for _ in 0..200 {
        let mut b = [0u8; 32];
        rand_core::RngCore::fill_bytes(&mut OsRng, &mut b);
        let ours = base64url_32(&b);
        assert_eq!(&ours[..], URL_SAFE_NO_PAD.encode(b).as_bytes());
    }
}

#[test]
fn acik_anahtar_okunur() {
    let k = kur();
    let client = PasskeyWalletClient::new(&k.env, &k.wallet);
    let pk = k.sk.verifying_key().to_encoded_point(false);
    assert_eq!(client.public_key().to_array().to_vec(), pk.as_bytes().to_vec());
}
