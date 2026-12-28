extern crate std;
use super::*;
use soroban_sdk::{testutils::BytesN as _, Bytes};

const WALLET_WASM: &[u8] = include_bytes!("../../../dist/stellarkino_passkey_wallet.wasm");

mod wallet {
    soroban_sdk::contractimport!(file = "../../dist/stellarkino_passkey_wallet.wasm");
}

fn kur() -> (Env, WalletFactoryClient<'static>) {
    let env = Env::default();
    let hash = env.deployer().upload_contract_wasm(Bytes::from_slice(&env, WALLET_WASM));
    let id = env.register(WalletFactory, (hash,));
    let client = WalletFactoryClient::new(&env, &id);
    (env, client)
}

fn anahtar(env: &Env) -> BytesN<65> {
    let mut a = BytesN::<65>::random(env).to_array();
    a[0] = 4;
    BytesN::from_array(env, &a)
}

#[test]
fn cuzdan_kurulur_ve_anahtari_dogru() {
    let (env, f) = kur();
    let pk = anahtar(&env);
    let beklenen = f.address_of(&pk);
    let adres = f.deploy(&pk);
    assert_eq!(adres, beklenen);
    assert!(adres.exists());
    let w = wallet::Client::new(&env, &adres);
    assert_eq!(w.public_key(), pk);
}

#[test]
fn ikinci_kurulum_ayni_adresi_doner() {
    let (env, f) = kur();
    let pk = anahtar(&env);
    let a = f.deploy(&pk);
    let b = f.deploy(&pk);
    assert_eq!(a, b);
}

#[test]
fn farkli_anahtarlar_farkli_adres() {
    let (env, f) = kur();
    let a = f.deploy(&anahtar(&env));
    let b = f.deploy(&anahtar(&env));
    assert_ne!(a, b);
}

#[test]
fn kurulumdan_once_adres_bos() {
    let (env, f) = kur();
    let pk = anahtar(&env);
    assert!(!f.address_of(&pk).exists());
}
