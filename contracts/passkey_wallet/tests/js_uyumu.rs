//! Ön yüz ve sunucunun JavaScript kodu ile kontratın birbirini anladığını
//! kanıtlar. `js_vector.json`, app/test/vector-uret.mjs ile üretildi:
//! JS cüzdan adresini hesapladı, yetki özetini çıkardı, Node ile DER imza attı
//! (bilerek yüksek-S), imzayı low-S ham biçime çevirip girdiye yerleştirdi.
use sha2::{Digest, Sha256};
use soroban_sdk::{
    contract, contractimpl,
    testutils::{Ledger},
    xdr::{self, ReadXdr, Limits},
    Address, Bytes, BytesN, Env,
};

mod factory {
    soroban_sdk::contractimport!(file = "../../dist/stellarkino_wallet_factory.wasm");
}
const WALLET_WASM: &[u8] = include_bytes!("../../../dist/stellarkino_passkey_wallet.wasm");

#[contract]
pub struct Ping;

#[contractimpl]
impl Ping {
    pub fn ping(_env: Env, wallet: Address) {
        wallet.require_auth();
    }
}

struct V {
    passphrase: String,
    factory: String,
    ping: String,
    wallet: String,
    pk: [u8; 65],
    entry: xdr::SorobanAuthorizationEntry,
}

fn oku() -> V {
    let j: serde_json::Value = serde_json::from_str(include_str!("js_vector.json")).unwrap();
    let s = |k: &str| j[k].as_str().unwrap().to_string();
    let pk_vec: Vec<u8> = (0..65)
        .map(|i| u8::from_str_radix(&s("public_key_hex")[i * 2..i * 2 + 2], 16).unwrap())
        .collect();
    assert!(j["der_was_high_s"].as_bool().unwrap(), "ornek yuksek-S donusumunu sinamali");
    V {
        passphrase: s("passphrase"),
        factory: s("factory"),
        ping: s("ping"),
        wallet: s("wallet"),
        pk: pk_vec.try_into().unwrap(),
        entry: xdr::SorobanAuthorizationEntry::from_xdr_base64(s("entry_xdr"), Limits::none()).unwrap(),
    }
}

fn kur(v: &V) -> (Env, Address, PingClient<'static>) {
    let env = Env::default();
    env.ledger().set_network_id(Sha256::digest(v.passphrase.as_bytes()).into());
    env.ledger().set_sequence_number(500);

    let wasm_hash = env.deployer().upload_contract_wasm(Bytes::from_slice(&env, WALLET_WASM));
    let factory_addr = Address::from_str(&env, &v.factory);
    env.register_at(&factory_addr, factory::WASM, (wasm_hash,));
    let f = factory::Client::new(&env, &factory_addr);

    let pk = BytesN::from_array(&env, &v.pk);
    let hesaplanan = f.address_of(&pk);
    assert_eq!(hesaplanan, Address::from_str(&env, &v.wallet), "JS cuzdan adresi kontratla ayni olmali");
    let wallet = f.deploy(&pk);

    let ping_addr = Address::from_str(&env, &v.ping);
    env.register_at(&ping_addr, Ping, ());
    let p = PingClient::new(&env, &ping_addr);
    (env, wallet, p)
}

#[test]
fn js_ile_imzalanan_girdi_kontrattan_gecer() {
    let v = oku();
    let (env, wallet, p) = kur(&v);
    env.set_auths(&[v.entry.clone()]);
    p.ping(&wallet);
}

#[test]
fn js_girdisinde_nonce_degisirse_reddedilir() {
    let v = oku();
    let (env, wallet, p) = kur(&v);
    let mut e = v.entry.clone();
    if let xdr::SorobanCredentials::Address(ref mut c) = e.credentials {
        c.nonce += 1;
    }
    env.set_auths(&[e]);
    assert!(p.try_ping(&wallet).is_err());
}

#[test]
fn suresi_gecmis_girdi_reddedilir() {
    let v = oku();
    let (env, wallet, p) = kur(&v);
    env.ledger().set_sequence_number(1001);
    env.set_auths(&[v.entry.clone()]);
    assert!(p.try_ping(&wallet).is_err());
}
