//! StellarKino bilet kasasi (ticket vault).
//!
//! Bir oda kurucusu (host) izleme odasi icin bilet fiyati belirler. Izleyiciler
//! USDC veya EURC gibi izinli bir token ile bilet alir, para gosterim baslayana
//! kadar kontratta emanette durur. Gosterim baslamadan once izleyici iade
//! alabilir; oda iptal edilirse her zaman iade alabilir. Gosterim basladiktan
//! sonra host kazancini ceker, kucuk bir platform payi hazineye gider.
//! Bahsis (tip) dogrudan host'a gider.
//!
//! Guvenlik notlari:
//! - Her para hareketi parayi gonderen adresin `require_auth` imzasini ister.
//! - Sadece admin'in izin verdigi token kontratlari kullanilabilir.
//! - Tum toplama/cikarma islemleri kontrollu (checked) yapilir.
//! - Durum degisikligi token transferinden once yazilir.
//! - Platform payi en fazla %10 (1000 bps) olabilir.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error,
    token, Address, Env,
};

/// Platform payi icin ust sinir: %10.
pub const MAX_FEE_BPS: u32 = 1_000;
const BPS_DENOMINATOR: i128 = 10_000;

// Yaklasik 5 saniyelik ledger ile gun hesabi.
const DAY_IN_LEDGERS: u32 = 17_280;
const INSTANCE_BUMP: u32 = 30 * DAY_IN_LEDGERS;
const INSTANCE_THRESHOLD: u32 = INSTANCE_BUMP - DAY_IN_LEDGERS;
const PERSISTENT_BUMP: u32 = 60 * DAY_IN_LEDGERS;
const PERSISTENT_THRESHOLD: u32 = PERSISTENT_BUMP - DAY_IN_LEDGERS;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    FeeTooHigh = 1,
    TokenNotAllowed = 2,
    InvalidPrice = 3,
    InvalidAmount = 4,
    InvalidSeats = 5,
    StartInPast = 6,
    RoomNotFound = 7,
    RoomCancelled = 8,
    RoomFull = 9,
    AlreadyHasTicket = 10,
    TicketNotFound = 11,
    RefundClosed = 12,
    ShowNotStarted = 13,
    AlreadyWithdrawn = 14,
    MathOverflow = 15,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Admin,
    Treasury,
    FeeBps,
    NextRoomId,
    AllowedToken(Address),
    Room(u64),
    Ticket(u64, Address),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Room {
    pub host: Address,
    pub token: Address,
    pub price: i128,
    /// Gosterimin baslama zamani (ledger timestamp, saniye).
    pub starts_at: u64,
    /// 0 ise koltuk siniri yok.
    pub max_seats: u32,
    pub sold: u32,
    /// Kontratta emanette duran bilet parasi.
    pub escrow: i128,
    pub cancelled: bool,
    pub withdrawn: bool,
    /// Oda kuruldugu andaki platform payi. Sonradan degisse bile bu odayi etkilemez.
    pub fee_bps: u32,
}

#[contractevent(topics = ["stellarkino", "room_created"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RoomCreated {
    #[topic]
    pub room_id: u64,
    pub host: Address,
    pub token: Address,
    pub price: i128,
    pub starts_at: u64,
    pub max_seats: u32,
}

#[contractevent(topics = ["stellarkino", "ticket_bought"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TicketBought {
    #[topic]
    pub room_id: u64,
    pub payer: Address,
    pub viewer: Address,
    pub amount: i128,
}

#[contractevent(topics = ["stellarkino", "refunded"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Refunded {
    #[topic]
    pub room_id: u64,
    pub viewer: Address,
    pub amount: i128,
}

#[contractevent(topics = ["stellarkino", "room_cancelled"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RoomCancelled {
    #[topic]
    pub room_id: u64,
}

#[contractevent(topics = ["stellarkino", "withdrawn"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Withdrawn {
    #[topic]
    pub room_id: u64,
    pub host_amount: i128,
    pub fee_amount: i128,
}

#[contractevent(topics = ["stellarkino", "tipped"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Tipped {
    #[topic]
    pub room_id: u64,
    pub from: Address,
    pub token: Address,
    pub amount: i128,
}

#[contractevent(topics = ["stellarkino", "config"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ConfigChanged {
    pub admin: Address,
    pub treasury: Address,
    pub fee_bps: u32,
}

#[contractevent(topics = ["stellarkino", "token_allowed"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TokenAllowed {
    #[topic]
    pub token: Address,
    pub allowed: bool,
}

#[contract]
pub struct TicketVault;

#[contractimpl]
impl TicketVault {
    /// Kontrat yuklenirken bir kez calisir.
    pub fn __constructor(env: Env, admin: Address, treasury: Address, fee_bps: u32) {
        if fee_bps > MAX_FEE_BPS {
            panic_with_error!(&env, Error::FeeTooHigh);
        }
        let st = env.storage().instance();
        st.set(&DataKey::Admin, &admin);
        st.set(&DataKey::Treasury, &treasury);
        st.set(&DataKey::FeeBps, &fee_bps);
        st.set(&DataKey::NextRoomId, &1u64);
        bump_instance(&env);
    }

    // ------------------------------------------------------------------
    // Admin
    // ------------------------------------------------------------------

    /// Bir token kontratini (USDC, EURC vb.) izinli listeye ekler veya cikarir.
    pub fn set_token_allowed(env: Env, token: Address, allowed: bool) {
        admin(&env).require_auth();
        let key = DataKey::AllowedToken(token.clone());
        if allowed {
            env.storage().persistent().set(&key, &true);
            bump_persistent(&env, &key);
        } else {
            env.storage().persistent().remove(&key);
        }
        bump_instance(&env);
        TokenAllowed { token, allowed }.publish(&env);
    }

    /// Platform payini ve hazine adresini gunceller. Mevcut odalari etkilemez.
    pub fn set_fee(env: Env, treasury: Address, fee_bps: u32) {
        let admin = admin(&env);
        admin.require_auth();
        if fee_bps > MAX_FEE_BPS {
            panic_with_error!(&env, Error::FeeTooHigh);
        }
        let st = env.storage().instance();
        st.set(&DataKey::Treasury, &treasury);
        st.set(&DataKey::FeeBps, &fee_bps);
        bump_instance(&env);
        ConfigChanged { admin, treasury, fee_bps }.publish(&env);
    }

    /// Admin yetkisini baska adrese devreder. Yeni admin de imza atmalidir.
    pub fn set_admin(env: Env, new_admin: Address) {
        admin(&env).require_auth();
        new_admin.require_auth();
        let st = env.storage().instance();
        st.set(&DataKey::Admin, &new_admin);
        bump_instance(&env);
        ConfigChanged {
            admin: new_admin,
            treasury: st.get(&DataKey::Treasury).unwrap(),
            fee_bps: st.get(&DataKey::FeeBps).unwrap(),
        }
        .publish(&env);
    }

    // ------------------------------------------------------------------
    // Host
    // ------------------------------------------------------------------

    /// Yeni izleme odasi kurar ve oda numarasini dondurur.
    pub fn create_room(
        env: Env,
        host: Address,
        token: Address,
        price: i128,
        starts_at: u64,
        max_seats: u32,
    ) -> u64 {
        host.require_auth();
        if price <= 0 {
            panic_with_error!(&env, Error::InvalidPrice);
        }
        if starts_at <= env.ledger().timestamp() {
            panic_with_error!(&env, Error::StartInPast);
        }
        require_allowed_token(&env, &token);

        let st = env.storage().instance();
        let room_id: u64 = st.get(&DataKey::NextRoomId).unwrap();
        let next = room_id
            .checked_add(1)
            .unwrap_or_else(|| panic_with_error!(&env, Error::MathOverflow));
        st.set(&DataKey::NextRoomId, &next);
        let fee_bps: u32 = st.get(&DataKey::FeeBps).unwrap();

        let room = Room {
            host: host.clone(),
            token: token.clone(),
            price,
            starts_at,
            max_seats,
            sold: 0,
            escrow: 0,
            cancelled: false,
            withdrawn: false,
            fee_bps,
        };
        save_room(&env, room_id, &room);
        bump_instance(&env);

        RoomCreated { room_id, host, token, price, starts_at, max_seats }.publish(&env);
        room_id
    }

    /// Odayi iptal eder. Iptalden sonra tum bilet sahipleri iade alabilir.
    /// Kazanc cekildikten sonra iptal edilemez.
    pub fn cancel_room(env: Env, room_id: u64) {
        let mut room = load_room(&env, room_id);
        room.host.require_auth();
        if room.withdrawn {
            panic_with_error!(&env, Error::AlreadyWithdrawn);
        }
        if room.cancelled {
            panic_with_error!(&env, Error::RoomCancelled);
        }
        room.cancelled = true;
        save_room(&env, room_id, &room);
        RoomCancelled { room_id }.publish(&env);
    }

    /// Gosterim basladiktan sonra host emanetteki parayi ceker.
    /// Platform payi hazineye, kalani host'a gider. Ceken host'a giden tutari dondurur.
    pub fn withdraw(env: Env, room_id: u64) -> i128 {
        let mut room = load_room(&env, room_id);
        room.host.require_auth();
        if room.cancelled {
            panic_with_error!(&env, Error::RoomCancelled);
        }
        if room.withdrawn {
            panic_with_error!(&env, Error::AlreadyWithdrawn);
        }
        if env.ledger().timestamp() < room.starts_at {
            panic_with_error!(&env, Error::ShowNotStarted);
        }

        let total = room.escrow;
        let fee_amount = total
            .checked_mul(room.fee_bps as i128)
            .unwrap_or_else(|| panic_with_error!(&env, Error::MathOverflow))
            / BPS_DENOMINATOR;
        let host_amount = total
            .checked_sub(fee_amount)
            .unwrap_or_else(|| panic_with_error!(&env, Error::MathOverflow));

        // Once durum, sonra transfer.
        room.escrow = 0;
        room.withdrawn = true;
        save_room(&env, room_id, &room);

        let client = token::Client::new(&env, &room.token);
        let me = env.current_contract_address();
        if fee_amount > 0 {
            client.transfer(&me, &treasury(&env), &fee_amount);
        }
        if host_amount > 0 {
            client.transfer(&me, &room.host, &host_amount);
        }

        Withdrawn { room_id, host_amount, fee_amount }.publish(&env);
        host_amount
    }

    // ------------------------------------------------------------------
    // Izleyici
    // ------------------------------------------------------------------

    /// Izleyici kendi bileti icin oder.
    pub fn buy_ticket(env: Env, viewer: Address, room_id: u64) {
        Self::buy_ticket_for(env, viewer.clone(), viewer, room_id);
    }

    /// `payer` oder, bilet `viewer` adina yazilir. Hediye bilet veya baska
    /// agdan CCTP ile gelen USDC'yi bilete ceviren bir aracilik (relayer)
    /// adresi icin kullanilir. Iade her zaman bileti tutan `viewer`'a gider.
    pub fn buy_ticket_for(env: Env, payer: Address, viewer: Address, room_id: u64) {
        payer.require_auth();
        let mut room = load_room(&env, room_id);
        if room.cancelled {
            panic_with_error!(&env, Error::RoomCancelled);
        }
        if room.withdrawn {
            panic_with_error!(&env, Error::AlreadyWithdrawn);
        }
        if room.max_seats != 0 && room.sold >= room.max_seats {
            panic_with_error!(&env, Error::RoomFull);
        }
        let tkey = DataKey::Ticket(room_id, viewer.clone());
        if env.storage().persistent().has(&tkey) {
            panic_with_error!(&env, Error::AlreadyHasTicket);
        }

        let amount = room.price;
        room.sold = room
            .sold
            .checked_add(1)
            .unwrap_or_else(|| panic_with_error!(&env, Error::MathOverflow));
        room.escrow = room
            .escrow
            .checked_add(amount)
            .unwrap_or_else(|| panic_with_error!(&env, Error::MathOverflow));
        save_room(&env, room_id, &room);
        // Bilete odenen tutar saklanir; iade tam bu tutar uzerinden yapilir.
        env.storage().persistent().set(&tkey, &amount);
        bump_persistent(&env, &tkey);

        token::Client::new(&env, &room.token).transfer(
            &payer,
            &env.current_contract_address(),
            &amount,
        );

        TicketBought { room_id, payer, viewer, amount }.publish(&env);
    }

    /// Bileti iade eder. Gosterim baslamadan once veya oda iptal edildiyse acik.
    pub fn refund(env: Env, viewer: Address, room_id: u64) -> i128 {
        viewer.require_auth();
        let mut room = load_room(&env, room_id);
        let refund_open = room.cancelled || env.ledger().timestamp() < room.starts_at;
        if !refund_open || room.withdrawn {
            panic_with_error!(&env, Error::RefundClosed);
        }
        let tkey = DataKey::Ticket(room_id, viewer.clone());
        let amount: i128 = env
            .storage()
            .persistent()
            .get(&tkey)
            .unwrap_or_else(|| panic_with_error!(&env, Error::TicketNotFound));

        room.sold = room
            .sold
            .checked_sub(1)
            .unwrap_or_else(|| panic_with_error!(&env, Error::MathOverflow));
        room.escrow = room
            .escrow
            .checked_sub(amount)
            .unwrap_or_else(|| panic_with_error!(&env, Error::MathOverflow));
        save_room(&env, room_id, &room);
        env.storage().persistent().remove(&tkey);

        token::Client::new(&env, &room.token).transfer(
            &env.current_contract_address(),
            &viewer,
            &amount,
        );

        Refunded { room_id, viewer, amount }.publish(&env);
        amount
    }

    /// Host'a dogrudan bahsis gonderir (izinli herhangi bir token ile).
    pub fn tip(env: Env, from: Address, room_id: u64, token: Address, amount: i128) {
        from.require_auth();
        if amount <= 0 {
            panic_with_error!(&env, Error::InvalidAmount);
        }
        require_allowed_token(&env, &token);
        let room = load_room(&env, room_id);
        token::Client::new(&env, &token).transfer(&from, &room.host, &amount);
        Tipped { room_id, from, token, amount }.publish(&env);
    }

    // ------------------------------------------------------------------
    // Okuma
    // ------------------------------------------------------------------

    pub fn get_room(env: Env, room_id: u64) -> Room {
        load_room(&env, room_id)
    }

    /// Izleyicinin bu oda icin gecerli bileti var mi? Sunucu odaya alirken bunu sorar.
    pub fn has_ticket(env: Env, room_id: u64, viewer: Address) -> bool {
        env.storage()
            .persistent()
            .has(&DataKey::Ticket(room_id, viewer))
    }

    pub fn is_token_allowed(env: Env, token: Address) -> bool {
        env.storage()
            .persistent()
            .has(&DataKey::AllowedToken(token))
    }

    pub fn fee_bps(env: Env) -> u32 {
        env.storage().instance().get(&DataKey::FeeBps).unwrap()
    }

    pub fn admin(env: Env) -> Address {
        admin(&env)
    }

    pub fn treasury(env: Env) -> Address {
        treasury(&env)
    }
}

// ----------------------------------------------------------------------
// Yardimcilar
// ----------------------------------------------------------------------

fn admin(env: &Env) -> Address {
    env.storage().instance().get(&DataKey::Admin).unwrap()
}

fn treasury(env: &Env) -> Address {
    env.storage().instance().get(&DataKey::Treasury).unwrap()
}

fn require_allowed_token(env: &Env, token: &Address) {
    let key = DataKey::AllowedToken(token.clone());
    if !env.storage().persistent().has(&key) {
        panic_with_error!(env, Error::TokenNotAllowed);
    }
}

fn load_room(env: &Env, room_id: u64) -> Room {
    let key = DataKey::Room(room_id);
    let room: Room = env
        .storage()
        .persistent()
        .get(&key)
        .unwrap_or_else(|| panic_with_error!(env, Error::RoomNotFound));
    bump_persistent(env, &key);
    room
}

fn save_room(env: &Env, room_id: u64, room: &Room) {
    let key = DataKey::Room(room_id);
    env.storage().persistent().set(&key, room);
    bump_persistent(env, &key);
}

fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);
}

fn bump_persistent(env: &Env, key: &DataKey) {
    env.storage()
        .persistent()
        .extend_ttl(key, PERSISTENT_THRESHOLD, PERSISTENT_BUMP);
}

#[cfg(test)]
mod test;
