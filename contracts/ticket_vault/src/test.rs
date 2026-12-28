#![cfg(test)]
extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    Address, Env,
};

fn e(err: Error) -> soroban_sdk::Error {
    soroban_sdk::Error::from_contract_error(err as u32)
}

const START: u64 = 10_000;
const PRICE: i128 = 5_0000000; // 5 USDC (7 ondalik)

struct Setup<'a> {
    env: Env,
    vault: TicketVaultClient<'a>,
    usdc: TokenClient<'a>,
    usdc_admin: StellarAssetClient<'a>,
    eurc: TokenClient<'a>,
    eurc_admin: StellarAssetClient<'a>,
    admin: Address,
    treasury: Address,
    host: Address,
}

fn setup(fee_bps: u32) -> Setup<'static> {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_000);

    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    let host = Address::generate(&env);

    let issuer = Address::generate(&env);
    let usdc_sac = env.register_stellar_asset_contract_v2(issuer.clone());
    let eurc_sac = env.register_stellar_asset_contract_v2(issuer);

    let vault_id = env.register(TicketVault, (&admin, &treasury, fee_bps));
    let vault = TicketVaultClient::new(&env, &vault_id);
    vault.set_token_allowed(&usdc_sac.address(), &true);
    vault.set_token_allowed(&eurc_sac.address(), &true);

    Setup {
        usdc: TokenClient::new(&env, &usdc_sac.address()),
        usdc_admin: StellarAssetClient::new(&env, &usdc_sac.address()),
        eurc: TokenClient::new(&env, &eurc_sac.address()),
        eurc_admin: StellarAssetClient::new(&env, &eurc_sac.address()),
        env,
        vault,
        admin,
        treasury,
        host,
    }
}

impl Setup<'_> {
    fn viewer(&self, usdc: i128) -> Address {
        let v = Address::generate(&self.env);
        if usdc > 0 {
            self.usdc_admin.mint(&v, &usdc);
        }
        v
    }

    fn room(&self, max_seats: u32) -> u64 {
        self.vault
            .create_room(&self.host, &self.usdc.address, &PRICE, &START, &max_seats)
    }

    fn at(&self, t: u64) {
        self.env.ledger().set_timestamp(t);
    }
}

// ---------------------------------------------------------------- odeme

#[test]
fn bilet_alinca_para_emanete_gecer() {
    let s = setup(250);
    let room = s.room(0);
    let v = s.viewer(20_0000000);

    s.vault.buy_ticket(&v, &room);

    assert!(s.vault.has_ticket(&room, &v));
    assert_eq!(s.usdc.balance(&v), 15_0000000);
    assert_eq!(s.usdc.balance(&s.vault.address), PRICE);
    let r = s.vault.get_room(&room);
    assert_eq!(r.sold, 1);
    assert_eq!(r.escrow, PRICE);
}

#[test]
fn host_gosterimden_sonra_payi_dusulmus_kazanci_ceker() {
    let s = setup(250); // %2.5
    let room = s.room(0);
    let a = s.viewer(PRICE);
    let b = s.viewer(PRICE);
    s.vault.buy_ticket(&a, &room);
    s.vault.buy_ticket(&b, &room);

    s.at(START);
    let paid = s.vault.withdraw(&room);

    // 10 USDC toplam, %2.5 = 0.25 USDC hazineye
    assert_eq!(paid, 9_7500000);
    assert_eq!(s.usdc.balance(&s.host), 9_7500000);
    assert_eq!(s.usdc.balance(&s.treasury), 2500000);
    assert_eq!(s.usdc.balance(&s.vault.address), 0);
    let r = s.vault.get_room(&room);
    assert!(r.withdrawn);
    assert_eq!(r.escrow, 0);
}

#[test]
fn sifir_pay_ile_hepsi_hosta_gider() {
    let s = setup(0);
    let room = s.room(0);
    let a = s.viewer(PRICE);
    s.vault.buy_ticket(&a, &room);
    s.at(START + 1);
    assert_eq!(s.vault.withdraw(&room), PRICE);
    assert_eq!(s.usdc.balance(&s.treasury), 0);
}

#[test]
fn baskasi_adina_bilet_alinabilir_iade_bilet_sahibine_gider() {
    let s = setup(250);
    let room = s.room(0);
    let relayer = s.viewer(PRICE); // CCTP ile gelen USDC'yi tutan adres
    let viewer = s.viewer(0);

    s.vault.buy_ticket_for(&relayer, &viewer, &room);
    assert!(s.vault.has_ticket(&room, &viewer));
    assert!(!s.vault.has_ticket(&room, &relayer));
    assert_eq!(s.usdc.balance(&relayer), 0);

    s.vault.refund(&viewer, &room);
    assert_eq!(s.usdc.balance(&viewer), PRICE);
    assert_eq!(s.usdc.balance(&relayer), 0);
}

#[test]
fn ayni_kisi_iki_bilet_alamaz() {
    let s = setup(250);
    let room = s.room(0);
    let v = s.viewer(2 * PRICE);
    s.vault.buy_ticket(&v, &room);
    assert_eq!(
        s.vault.try_buy_ticket(&v, &room),
        Err(Ok(e(Error::AlreadyHasTicket)))
    );
    assert_eq!(s.usdc.balance(&v), PRICE);
}

#[test]
fn koltuk_siniri_dolunca_satis_durur() {
    let s = setup(250);
    let room = s.room(1);
    let a = s.viewer(PRICE);
    let b = s.viewer(PRICE);
    s.vault.buy_ticket(&a, &room);
    assert_eq!(s.vault.try_buy_ticket(&b, &room), Err(Ok(e(Error::RoomFull))));

    // a iade alirsa koltuk bosalir
    s.vault.refund(&a, &room);
    s.vault.buy_ticket(&b, &room);
    assert!(s.vault.has_ticket(&room, &b));
}

#[test]
fn bakiyesi_yetmeyen_bilet_alamaz_ve_durum_degismez() {
    let s = setup(250);
    let room = s.room(0);
    let v = s.viewer(PRICE - 1);
    assert!(s.vault.try_buy_ticket(&v, &room).is_err());
    assert!(!s.vault.has_ticket(&room, &v));
    assert_eq!(s.vault.get_room(&room).sold, 0);
}

#[test]
fn izinsiz_token_ile_oda_kurulamaz() {
    let s = setup(250);
    let fake = s.env.register_stellar_asset_contract_v2(Address::generate(&s.env));
    assert_eq!(
        s.vault
            .try_create_room(&s.host, &fake.address(), &PRICE, &START, &0),
        Err(Ok(e(Error::TokenNotAllowed)))
    );
}

#[test]
fn izni_kaldirilan_token_yeni_odada_kullanilamaz() {
    let s = setup(250);
    s.vault.set_token_allowed(&s.eurc.address, &false);
    assert!(!s.vault.is_token_allowed(&s.eurc.address));
    assert_eq!(
        s.vault
            .try_create_room(&s.host, &s.eurc.address, &PRICE, &START, &0),
        Err(Ok(e(Error::TokenNotAllowed)))
    );
}

#[test]
fn gecersiz_fiyat_ve_gecmis_tarih_reddedilir() {
    let s = setup(250);
    assert_eq!(
        s.vault.try_create_room(&s.host, &s.usdc.address, &0, &START, &0),
        Err(Ok(e(Error::InvalidPrice)))
    );
    assert_eq!(
        s.vault.try_create_room(&s.host, &s.usdc.address, &-1, &START, &0),
        Err(Ok(e(Error::InvalidPrice)))
    );
    assert_eq!(
        s.vault.try_create_room(&s.host, &s.usdc.address, &PRICE, &1_000, &0),
        Err(Ok(e(Error::StartInPast)))
    );
}

#[test]
fn oda_numaralari_artarak_gider() {
    let s = setup(250);
    assert_eq!(s.room(0), 1);
    assert_eq!(s.room(0), 2);
    assert_eq!(s.room(0), 3);
}

// ---------------------------------------------------------------- iade

#[test]
fn gosterimden_once_iade_alinir() {
    let s = setup(250);
    let room = s.room(0);
    let v = s.viewer(PRICE);
    s.vault.buy_ticket(&v, &room);

    s.at(START - 1);
    assert_eq!(s.vault.refund(&v, &room), PRICE);

    assert_eq!(s.usdc.balance(&v), PRICE);
    assert!(!s.vault.has_ticket(&room, &v));
    let r = s.vault.get_room(&room);
    assert_eq!(r.sold, 0);
    assert_eq!(r.escrow, 0);
}

#[test]
fn gosterim_basladiktan_sonra_iade_kapanir() {
    let s = setup(250);
    let room = s.room(0);
    let v = s.viewer(PRICE);
    s.vault.buy_ticket(&v, &room);
    s.at(START);
    assert_eq!(s.vault.try_refund(&v, &room), Err(Ok(e(Error::RefundClosed))));
}

#[test]
fn iptal_edilen_odada_gosterimden_sonra_bile_iade_alinir() {
    let s = setup(250);
    let room = s.room(0);
    let a = s.viewer(PRICE);
    let b = s.viewer(PRICE);
    s.vault.buy_ticket(&a, &room);
    s.vault.buy_ticket(&b, &room);

    s.vault.cancel_room(&room);
    s.at(START + 3_600);

    s.vault.refund(&a, &room);
    s.vault.refund(&b, &room);
    assert_eq!(s.usdc.balance(&a), PRICE);
    assert_eq!(s.usdc.balance(&b), PRICE);
    assert_eq!(s.usdc.balance(&s.vault.address), 0);
    // host iptal edilen odadan para cekemez
    assert_eq!(s.vault.try_withdraw(&room), Err(Ok(e(Error::RoomCancelled))));
}

#[test]
fn iptal_edilen_odaya_bilet_satilmaz() {
    let s = setup(250);
    let room = s.room(0);
    s.vault.cancel_room(&room);
    let v = s.viewer(PRICE);
    assert_eq!(s.vault.try_buy_ticket(&v, &room), Err(Ok(e(Error::RoomCancelled))));
}

#[test]
fn bileti_olmayan_iade_alamaz() {
    let s = setup(250);
    let room = s.room(0);
    let v = s.viewer(0);
    assert_eq!(s.vault.try_refund(&v, &room), Err(Ok(e(Error::TicketNotFound))));
}

#[test]
fn ayni_bilet_iki_kez_iade_edilemez() {
    let s = setup(250);
    let room = s.room(0);
    let a = s.viewer(PRICE);
    let b = s.viewer(PRICE);
    s.vault.buy_ticket(&a, &room);
    s.vault.buy_ticket(&b, &room);
    s.vault.refund(&a, &room);
    assert_eq!(s.vault.try_refund(&a, &room), Err(Ok(e(Error::TicketNotFound))));
    // b'nin parasi hala emanette
    assert_eq!(s.usdc.balance(&s.vault.address), PRICE);
}

// ---------------------------------------------------------------- cekim

#[test]
fn gosterimden_once_cekim_yapilamaz() {
    let s = setup(250);
    let room = s.room(0);
    let v = s.viewer(PRICE);
    s.vault.buy_ticket(&v, &room);
    assert_eq!(s.vault.try_withdraw(&room), Err(Ok(e(Error::ShowNotStarted))));
}

#[test]
fn iki_kez_cekim_yapilamaz_ve_sonra_iptal_edilemez() {
    let s = setup(250);
    let room = s.room(0);
    let v = s.viewer(PRICE);
    s.vault.buy_ticket(&v, &room);
    s.at(START);
    s.vault.withdraw(&room);
    assert_eq!(s.vault.try_withdraw(&room), Err(Ok(e(Error::AlreadyWithdrawn))));
    assert_eq!(s.vault.try_cancel_room(&room), Err(Ok(e(Error::AlreadyWithdrawn))));
}

#[test]
fn oda_kurulduktan_sonra_pay_degisse_de_eski_pay_gecerli() {
    let s = setup(250);
    let room = s.room(0);
    s.vault.set_fee(&s.treasury, &1_000);
    let v = s.viewer(PRICE);
    s.vault.buy_ticket(&v, &room);
    s.at(START);
    s.vault.withdraw(&room);
    assert_eq!(s.usdc.balance(&s.treasury), PRICE * 250 / 10_000);
}

// ---------------------------------------------------------------- bahsis

#[test]
fn bahsis_dogrudan_hosta_gider() {
    let s = setup(250);
    let room = s.room(0);
    let fan = s.viewer(0);
    s.eurc_admin.mint(&fan, &3_0000000);

    s.vault.tip(&fan, &room, &s.eurc.address, &3_0000000);

    assert_eq!(s.eurc.balance(&s.host), 3_0000000);
    assert_eq!(s.eurc.balance(&fan), 0);
    assert_eq!(s.eurc.balance(&s.vault.address), 0);
}

#[test]
fn sifir_veya_eksi_bahsis_reddedilir() {
    let s = setup(250);
    let room = s.room(0);
    let fan = s.viewer(PRICE);
    assert_eq!(
        s.vault.try_tip(&fan, &room, &s.usdc.address, &0),
        Err(Ok(e(Error::InvalidAmount)))
    );
    assert_eq!(
        s.vault.try_tip(&fan, &room, &s.usdc.address, &-5),
        Err(Ok(e(Error::InvalidAmount)))
    );
}

#[test]
fn olmayan_odaya_islem_yapilamaz() {
    let s = setup(250);
    let v = s.viewer(PRICE);
    assert_eq!(s.vault.try_buy_ticket(&v, &99), Err(Ok(e(Error::RoomNotFound))));
    assert_eq!(
        s.vault.try_tip(&v, &99, &s.usdc.address, &1),
        Err(Ok(e(Error::RoomNotFound)))
    );
}

// ---------------------------------------------------------------- admin

#[test]
fn pay_ust_siniri_asilamaz() {
    let s = setup(250);
    assert_eq!(
        s.vault.try_set_fee(&s.treasury, &1_001),
        Err(Ok(e(Error::FeeTooHigh)))
    );
    s.vault.set_fee(&s.treasury, &1_000);
    assert_eq!(s.vault.fee_bps(), 1_000);
}

#[test]
#[should_panic]
fn kurulumda_yuksek_pay_reddedilir() {
    setup(1_001);
}

// ---------------------------------------------------------------- yetki

#[test]
fn imzasiz_bilet_alinamaz() {
    let env = Env::default();
    env.ledger().set_timestamp(1_000);
    let admin = Address::generate(&env);
    let host = Address::generate(&env);
    let issuer = Address::generate(&env);
    let usdc = env.register_stellar_asset_contract_v2(issuer);
    let vault_id = env.register(TicketVault, (&admin, &admin, 250u32));
    let vault = TicketVaultClient::new(&env, &vault_id);

    env.mock_all_auths();
    vault.set_token_allowed(&usdc.address(), &true);
    let room = vault.create_room(&host, &usdc.address(), &PRICE, &START, &0);
    let v = Address::generate(&env);
    StellarAssetClient::new(&env, &usdc.address()).mint(&v, &PRICE);

    // Bundan sonra hicbir imza taklit edilmiyor.
    env.set_auths(&[]);
    assert!(vault.try_buy_ticket(&v, &room).is_err());
    assert!(vault.try_set_fee(&admin, &0).is_err());
    assert!(vault.try_cancel_room(&room).is_err());
    assert!(vault.try_set_token_allowed(&usdc.address(), &false).is_err());
}

#[test]
fn islemler_dogru_kisinin_imzasini_ister() {
    use soroban_sdk::testutils::AuthorizedFunction;
    let s = setup(250);
    let room = s.room(0);
    let v = s.viewer(PRICE);

    s.vault.buy_ticket(&v, &room);
    let auths = s.env.auths();
    assert_eq!(auths[0].0, v);

    s.at(START);
    s.vault.withdraw(&room);
    let auths = s.env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, s.host);
    match &auths[0].1.function {
        AuthorizedFunction::Contract((addr, _, _)) => assert_eq!(addr, &s.vault.address),
        _ => panic!("beklenmeyen yetki"),
    }

    s.vault.set_fee(&s.treasury, &100);
    assert_eq!(s.env.auths()[0].0, s.admin);
}

#[test]
fn admin_devri_iki_tarafin_imzasini_ister() {
    let s = setup(250);
    let new_admin = Address::generate(&s.env);
    s.vault.set_admin(&new_admin);
    let signers: std::vec::Vec<Address> =
        s.env.auths().iter().map(|(a, _)| a.clone()).collect();
    assert!(signers.contains(&s.admin));
    assert!(signers.contains(&new_admin));
    assert_eq!(s.vault.admin(), new_admin);
}
