//! Uçtan uca: passkey cüzdanı, gerçek Soroban yetkilendirmesiyle (taklit yok)
//! TicketVault'tan bilet alır. Ön yüz ve sunucu da tam bu akışı izler:
//! yetki girdisini kur, özetini passkey ile imzala, imzayı girdiye koy.
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use p256::ecdsa::{signature::Signer, Signature as P256Sig, SigningKey};
use rand_core::OsRng;
use sha2::{Digest, Sha256};
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token, xdr, Address, Bytes, BytesN, Env, IntoVal, TryFromVal, Val,
};
use stellarkino_passkey_wallet::{PasskeyWallet, Signature};

mod vault {
    soroban_sdk::contractimport!(file = "../../dist/stellarkino_ticket_vault.wasm");
}

fn sc(env: &Env, v: impl IntoVal<Env, Val>) -> xdr::ScVal {
    let v: Val = v.into_val(env);
    xdr::ScVal::try_from_val(env, &v).unwrap()
}

fn cagri(_env: &Env, contract: &Address, fn_name: &str, args: Vec<xdr::ScVal>, subs: Vec<xdr::SorobanAuthorizedInvocation>) -> xdr::SorobanAuthorizedInvocation {
    xdr::SorobanAuthorizedInvocation {
        function: xdr::SorobanAuthorizedFunction::ContractFn(xdr::InvokeContractArgs {
            contract_address: contract.into(),
            function_name: xdr::ScSymbol(fn_name.try_into().unwrap()),
            args: args.try_into().unwrap(),
        }),
        sub_invocations: subs.try_into().unwrap(),
    }
}

/// Tarayıcının yapacağını taklit eder: challenge = base64url(payload).
fn passkey_imzasi(env: &Env, sk: &SigningKey, payload: &[u8; 32]) -> Signature {
    let mut ad = Sha256::digest(b"stellarkino.example").to_vec();
    ad.push(0x05);
    ad.extend_from_slice(&[0, 0, 0, 1]);
    let cd = format!(
        "{{\"type\":\"webauthn.get\",\"challenge\":\"{}\",\"origin\":\"https://stellarkino.example\",\"crossOrigin\":false}}",
        URL_SAFE_NO_PAD.encode(payload)
    );
    let mut msg = ad.clone();
    msg.extend_from_slice(&Sha256::digest(cd.as_bytes()));
    let sig: P256Sig = sk.sign(&msg);
    let sig = sig.normalize_s().unwrap_or(sig);
    let raw: [u8; 64] = sig.to_bytes().into();
    Signature {
        authenticator_data: Bytes::from_slice(env, &ad),
        client_data_json: Bytes::from_slice(env, cd.as_bytes()),
        signature: BytesN::from_array(env, &raw),
    }
}

fn yetki_girdisi(env: &Env, wallet: &Address, sk: &SigningKey, inv: xdr::SorobanAuthorizedInvocation, nonce: i64) -> xdr::SorobanAuthorizationEntry {
    let exp = env.ledger().sequence() + 100;
    let preimage = xdr::HashIdPreimage::SorobanAuthorization(xdr::HashIdPreimageSorobanAuthorization {
        network_id: xdr::Hash(env.ledger().network_id().to_array()),
        nonce,
        signature_expiration_ledger: exp,
        invocation: inv.clone(),
    });
    use xdr::WriteXdr;
    let payload: [u8; 32] = Sha256::digest(preimage.to_xdr(xdr::Limits::none()).unwrap()).into();
    let sig = passkey_imzasi(env, sk, &payload);
    xdr::SorobanAuthorizationEntry {
        credentials: xdr::SorobanCredentials::Address(xdr::SorobanAddressCredentials {
            address: wallet.into(),
            nonce,
            signature_expiration_ledger: exp,
            signature: sc(env, sig),
        }),
        root_invocation: inv,
    }
}

#[test]
fn passkey_cuzdani_gercek_imzayla_bilet_alir_ve_iade_eder() {
    let env = Env::default();
    env.ledger().set_timestamp(1_000);

    let sk = SigningKey::random(&mut OsRng);
    let pk: [u8; 65] = sk.verifying_key().to_encoded_point(false).as_bytes().try_into().unwrap();
    let wallet = env.register(PasskeyWallet, (BytesN::from_array(&env, &pk),));

    let admin = Address::generate(&env);
    let host = Address::generate(&env);
    let usdc = env.register_stellar_asset_contract_v2(admin.clone());
    let usdc_id = usdc.address();
    let tok = token::Client::new(&env, &usdc_id);

    let vault_id = env.register(vault::WASM, (admin.clone(), admin.clone(), 250u32));
    let v = vault::Client::new(&env, &vault_id);

    // Kurulum adımları (passkey dışı) taklit yetkiyle.
    env.mock_all_auths();
    token::StellarAssetClient::new(&env, &usdc_id).mint(&wallet, &50_0000000);
    v.set_token_allowed(&usdc_id, &true);
    let room = v.create_room(&host, &usdc_id, &10_0000000, &5_000, &0);

    // Bundan sonrası gerçek passkey imzasıyla.
    let price = 10_0000000i128;
    let inv = cagri(
        &env,
        &vault_id,
        "buy_ticket",
        vec![sc(&env, wallet.clone()), sc(&env, room)],
        vec![cagri(
            &env,
            &usdc_id,
            "transfer",
            vec![sc(&env, wallet.clone()), sc(&env, vault_id.clone()), sc(&env, price)],
            vec![],
        )],
    );
    env.set_auths(&[yetki_girdisi(&env, &wallet, &sk, inv, 1)]);
    v.buy_ticket(&wallet, &room);
    assert!(v.has_ticket(&room, &wallet));
    assert_eq!(tok.balance(&wallet), 40_0000000);

    // İade (gösterimden önce): vault cüzdana öder, cüzdan sadece refund'ı imzalar.
    let inv = cagri(&env, &vault_id, "refund", vec![sc(&env, wallet.clone()), sc(&env, room)], vec![]);
    env.set_auths(&[yetki_girdisi(&env, &wallet, &sk, inv, 2)]);
    assert_eq!(v.refund(&wallet, &room), price);
    assert_eq!(tok.balance(&wallet), 50_0000000);
}

#[test]
fn baska_passkey_ile_imzalanan_bilet_alimi_reddedilir() {
    let env = Env::default();
    env.ledger().set_timestamp(1_000);

    let sk = SigningKey::random(&mut OsRng);
    let saldirgan = SigningKey::random(&mut OsRng);
    let pk: [u8; 65] = sk.verifying_key().to_encoded_point(false).as_bytes().try_into().unwrap();
    let wallet = env.register(PasskeyWallet, (BytesN::from_array(&env, &pk),));

    let admin = Address::generate(&env);
    let host = Address::generate(&env);
    let usdc = env.register_stellar_asset_contract_v2(admin.clone());
    let usdc_id = usdc.address();
    let vault_id = env.register(vault::WASM, (admin.clone(), admin.clone(), 250u32));
    let v = vault::Client::new(&env, &vault_id);

    env.mock_all_auths();
    token::StellarAssetClient::new(&env, &usdc_id).mint(&wallet, &50_0000000);
    v.set_token_allowed(&usdc_id, &true);
    let room = v.create_room(&host, &usdc_id, &10_0000000, &5_000, &0);

    let inv = cagri(
        &env,
        &vault_id,
        "buy_ticket",
        vec![sc(&env, wallet.clone()), sc(&env, room)],
        vec![cagri(
            &env,
            &usdc_id,
            "transfer",
            vec![sc(&env, wallet.clone()), sc(&env, vault_id.clone()), sc(&env, 10_0000000i128)],
            vec![],
        )],
    );
    env.set_auths(&[yetki_girdisi(&env, &wallet, &saldirgan, inv, 1)]);
    assert!(v.try_buy_ticket(&wallet, &room).is_err());
    assert!(!v.has_ticket(&room, &wallet));
    assert_eq!(token::Client::new(&env, &usdc_id).balance(&wallet), 50_0000000);
}
