//! StellarKino cüzdan fabrikası.
//!
//! Her passkey için tek bir cüzdan adresi vardır: adres, açık anahtarın
//! sha256 özetinden türetilir. Böylece başkası aynı adrese farklı bir anahtar
//! koyamaz (adres kapma olmaz) ve kullanıcı yeni cihazda adresini hesaplayabilir.
#![no_std]

use soroban_sdk::{
    contract, contractevent, contractimpl, contracttype, Address, BytesN, ContractExecutable, Env,
};

#[contracttype]
enum DataKey {
    WalletWasm,
}

#[contractevent(topics = ["stellarkino", "wallet_created"])]
pub struct WalletCreated {
    #[topic]
    pub wallet: Address,
}

const TTL_THRESHOLD: u32 = 17_280 * 7;
const TTL_EXTEND: u32 = 17_280 * 30;

#[contract]
pub struct WalletFactory;

#[contractimpl]
impl WalletFactory {
    /// `wallet_wasm`: testnet'e yüklenmiş passkey cüzdanı wasm özetinin değeri.
    pub fn __constructor(env: Env, wallet_wasm: BytesN<32>) {
        env.storage().instance().set(&DataKey::WalletWasm, &wallet_wasm);
        env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
    }

    /// Bu açık anahtarın cüzdan adresi (kurulmuş olsun ya da olmasın).
    pub fn address_of(env: Env, public_key: BytesN<65>) -> Address {
        let salt = env.crypto().sha256(&public_key.into()).to_bytes();
        env.deployer().with_current_contract(salt).deployed_address()
    }

    /// Cüzdanı kurar. Zaten kuruluysa aynı adresi döner. Yetki istemez:
    /// adres anahtardan türediği için başkasının kurması zarar vermez.
    pub fn deploy(env: Env, public_key: BytesN<65>) -> Address {
        env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
        let salt = env.crypto().sha256(&public_key.clone().into()).to_bytes();
        let deployer = env.deployer().with_current_contract(salt);
        let addr = deployer.deployed_address();
        if addr.exists() {
            return addr;
        }
        let wasm: BytesN<32> = env.storage().instance().get(&DataKey::WalletWasm).unwrap();
        let addr = deployer.deploy_contract(ContractExecutable::Wasm(wasm), (public_key,));
        WalletCreated { wallet: addr.clone() }.publish(&env);
        addr
    }
}

#[cfg(test)]
mod test;
