# MindTrack

## Přihlášení účastníků (v6)

Pro otevření zápisů je potřeba účet s přezdívkou a heslem. Pro přihlášení na jiném zařízení použij stejný účet. Pokud máš v původním prohlížeči staré anonymní přihlášení, vyber **Vytvořit účet** přímo tam. Registrace převede tento účet pod stejným ID. Po přihlášení stejnou přezdívkou a heslem se načtou odeslané zápisy.

Přezdívka se v prohlížeči převede na interní přihlašovací identifikátor. Adresa používá vyhrazenou doménu `login.mindtrack.invalid` a neslouží pro poštu. Heslo ověřuje Supabase Auth. Přehled autora zobrazuje odeslané odpovědi a kód účastníka. Aplikace nepoptává skutečné jméno ani kontaktní e-mail.

Při uložení se vyplněná ranní nebo večerní část odešle autorovi pod kódem účastníka. Offline úpravy čekají na připojení. Odpovědi uložené v předchozí verzi při vypnutém sdílení se samy neodešlou. Účastník může svoje záznamy smazat v Historii.

## Historie projektu (v3.1 a další verze)

Denní zápis sociálních sítí, následujícího spánku a nálady. Stres, soustředění a volné poznámky se nesbírají. Datum označuje den používání sítí a nálady; spánek patří k noci, která po tomto dni následovala. Vyplňuje se ráno.

## Stav

Databáze je připravená a Anonymous Sign-Ins byly zapnuty. Před sběrem dat zbývá ověřit celý tok v prohlížeči. Verze 3 otevírá rovnou zápis, pět otázek je na jedné stránce, čas se vybírá dvěma kolečky vedle sebe (hodiny a minuty). Den obsahuje čas na sítích a náladu, druhý blok obsahuje večerní používání a spánek s konkrétními daty noci. Rozpracovaný formulář přežije obnovení stejné karty. Po uložení je dostupná oprava.

Nové večerní odpovědi jsou Ano/Ne (`before_bed`); starší `bed_minutes` zůstávají zachované. CSV obsahuje oddělené sloupce a verzi záznamu. Staré minuty se automaticky nepřevádějí na přímé odpovědi. Použij také migraci evening_yes_no; na existujícím projektu byla již provedena. Kontroly validace, importu/exportu, DOM formuláře a databázových omezení prošly; úplný vizuální a živý synchronizační test dosud neproběhl.

Advisors upozorňují na povolené anonymní účty (záměr; RLS nadále omezuje přístup na vlastní user_id) a vypnutou ochranu uniklých hesel (aplikace hesla nepoužívá). Viz https://supabase.com/docs/guides/database/database-advisors?queryGroups=lint&lint=0012_auth_allow_anonymous_sign_ins a https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection .

## Supabase

1. Projekt: `rukeziypxobbwzrjnlqj` (již existující projekt autora).
2. Spustit `supabase/migrations/202611050001_mindtrack_v2.sql` jednou na tomto projektu.
3. V Authentication → Sign In / Providers povolit Anonymous Sign-Ins.
4. `config.js` obsahuje pouze veřejnou adresu a veřejný publishable key. Nikdy sem nevkládat service_role ani secret key.
5. Každý účastník má vlastní Supabase Auth ID. RLS omezuje čtení, změny a mazání na jeho vlastní řádky. Autor vyhodnocuje data z dashboardu Supabase, nikoli přes veřejný administrátorský klíč ve webu.

Nový uživatel má automatické odesílání po uložení; u formuláře je informace o příjemci a účelu a odkaz na vypnutí odesílání. Nevyskakuje potvrzovací dialog. Samotné otevření aplikace nevytváří účet. Dřívější vypnutí sdílení u existujících uživatelů zůstává zachované. Opětovné zapnutí odešle i dosavadní místní záznamy. Verze informace je u nového účastníka označena 2026-11-v3-auto-notice; neznamená souhlas zaškrtnutím políčka. Přiložená migrace automatic_sharing_notice byla na existujícím projektu aplikována. Opravy využívají upsert podle účastníka a dne. Neodeslané změny zůstávají místně pro další pokus. Pozastavení nezničí již odeslaná data. Ukončení účasti smaže řádek účastníka a kaskádově jeho záznamy; místní kopie zůstává.

Původní v1 data se automaticky nepřevádějí, protože měla jiné časové přiřazení spánku. Lze je samostatně stáhnout. Nemíchat je s v2 výzkumem.

## Spuštění a ověření

`python3 -m http.server 8000` a otevřít `/`.

Ověřit zápis, opravu, export, import v2, výpadek internetu a opakované odeslání bez duplicit. Dva prohlížeče musí představovat dva oddělené účastníky. Po smazání dat prohlížeče nelze obnovit původní anonymní přihlášení jen ze zálohy záznamů.

Počet účastníků, doba sledování a doba uchování údajů dosud nejsou určeny. Před sběrem je musí autor sdělit účastníkům.

Kontroly v3.1: volba koleček, klávesnice, obnovení při editaci a rozpracovaný formulář; automatické odeslání přes mock adaptér a respektování vypnutého sdílení; databázový test obou verzí informace. Skutečný mobilní prohlížeč je ještě potřeba ověřit.

## Sleep units (v3.1.1)
For analysis use `social_minutes` and `sleep_minutes`: both contain total whole minutes. `sleep_minutes` is generated automatically for existing and future rows, including edits. `sleep_hours` remains for compatibility with existing clients; do not write to the generated column. 13.37 decimal hours corresponds to approximately 802 minutes, not 13 h 37 min. The app CSV uses `nasledujici_spanek_min`. The wheel UI and local backup format remain unchanged. Migration sleep_minutes was applied on 2026-11-07. Every whole-minute duration from 0 to 1440 was checked for round-trip conversion through numeric(4,2).

## v4: samostatný ranní a večerní zápis

Denní zápis otevře dvě karty pro vybraný den vyplňování (výchozí: dnes).
Ráno: délka a kvalita uplynulého spánku, sítě v poslední hodině před usnutím Ano/Ne.
Večer: čas na sítích a nálada za vybraný den. Hodiny/minuty zůstávají na dvou kolečkách.
Obě části se ukládají a automaticky odesílají nezávisle; lze je také zpětně doplnit nebo upravit.
Předchozí vypnutí odesílání zůstává respektováno.

`day` v databázi i CSV stále označuje den sociálních sítí/nálady; ranní zápis dne D patří k řádku D−1.
Například pondělní večer a úterní ráno tvoří jeden výzkumný řádek.
Chybějící část má NULL (v CSV prázdná pole), nikoli nuly. Statistiky ignorují chybějící hodnoty;
postřehy používají úplné dvojice. Nula minut zůstává platnou odpovědí.
Večerní čas je stav při vyplnění: další používání před usnutím může nastat až potom,
proto se ranní Ano nekontroluje proti večerní nule. Pro výzkum jde o omezení měření.
Doporučení účastníkům: večerní záznam vyplňovat co nejblíže konci dne.

Migrace `20261107104750_split_checkins.sql` je už aplikovaná v připojeném projektu.
Rozšiřuje dosavadní tabulku o možnost chybějící poloviny, zachovává data, generované
`sleep_minutes`, RLS i kompatibilitu stávající aplikace. Při novém nasazení použij migrace v pořadí.
Místní klíč úložiště zůstává v2; import čte zálohy 2/3/4, nové exporty mají verzi 4.

Ověření:
- `node tests/checkins.cjs`
- `NODE_PATH=/cesta/k/node_modules node tests/checkins-ui.cjs` (jsdom 26.1.0)
- Databázový test částečných řádků, doplnění druhé poloviny, NULL a odmítnutí nedokončené noci proběhl v transakci s rollbackem.
- Testy DOM používají mock cloudového přenosu. Vizuální/touch test na skutečném telefonu je ještě potřeba; automatický Chromium download v pracovním prostředí selhal na neúplném ZIP.

### v4.1: volitelné připomínky

V patičce otevři **Připomínky**, zapni ranní a/nebo večerní část, nastav časy a stiskni
**Zapnout / uložit připomínky**. Teprve tato akce žádá oprávnění. Poté lze odeslat zkušební
notifikaci (nejvýše jednou za minutu). Nastavení lze měnit a odběr vypnout.
Na iPhonu/iPadu nejprve přidej aplikaci na plochu a otevři ji z této ikony.
Při změně časového pásma znovu ulož nastavení. Letní/zimní čas se počítá podle zvoleného IANA pásma.

Backend v připojeném projektu je nasazený: `mindtrack-push`, Cron `mindtrack-reminders` každou minutu.
Stránka na GitHub Pages se aktualizuje po sloučení PR. Před prvním použitím obnov stránku;
pokud byla otevřená stará verze, zavři a znovu otevři aplikaci z plochy.

- Ranní připomínka kontroluje spánek u předchozího dne, večerní čas sítí u dnešního dne.
- Kontrolují se pouze odeslané odpovědi. Místní/offline záznamy server nevidí.
- Každá připomínka má jeden atomicky rezervovaný pokus za místní den. Neúspěšné pokusy se ten den neopakují, aby při nejistém výsledku nevznikaly duplicity.
- Odesílání je možné v 15minutovém okně po nastaveném čase; TTL zprávy je 15 minut. Výpadek serveru, offline zařízení nebo režim soustředění může způsobit zpoždění či nedoručení.
- Výběr a rezervace právě splatných připomínek probíhá v databázi; do funkce se neposílá celý seznam odběrů. Odesílání běží po dávkách 25, nejvýše 5 souběžně, maximálně 100 pokusů na běh a s časovým rozpočtem 40 sekund před zahájením další dávky. Nevybrané připomínky zůstávají dostupné pro další minutový běh, dokud trvá 15minutové okno.
- HTTP 404/410 odstraní neplatný odběr. Vypnutí smaže odběr na serveru a odhlásí zařízení.
- Ukončení účasti přes aplikaci vypne i serverový odběr. Pozastavení sdílení samo o sobě připomínky nevypíná.
- Zpráva obsahuje jen obecnou připomínku, datum a odkaz na příslušný formulář, žádné odpovědi.

Bezpečnost: browser používá ověřenou Supabase session. Funkce ověřuje JWT přes `auth.getUser`;
cron používá oddělený náhodný token. Gateway `verify_jwt=false` je záměrně nahrazeno těmito kontrolami,
nikoli veřejným oprávněním odesílat zprávy. Uživatel může měnit jen vlastní odběr.
Endpointy mají allowlist push poskytovatelů (Apple, Google, Mozilla, Windows), HTTPS a zákaz přesměrování.
Privátní VAPID klíč a cron token vznikají na serveru, jsou v serverové tabulce s RLS a odebranými
oprávněními `anon`/`authenticated`, nejsou ve frontendu ani GitHubu. Do logů neukládáme endpointy či obsah odpovědí.
Tabulka technických pokusů se čistí po 30 dnech.

Advisors: serverové tabulky config/deliveries mají záměrně RLS bez klientských politik
([vysvětlení](https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy)).
Politiky anonymních účastníků i systémového Cronu vyhodnoť podle vlastnictví řádků
([kontrola](https://supabase.com/docs/guides/database/database-advisors?queryGroups=lint&lint=0012_auth_allow_anonymous_sign_ins));
nejde o veřejný přístup ke všem záznamům. Dosavadní upozornění na ochranu hesel zůstává; aplikace nemá heslové přihlášení.

Ověření navíc: `node tests/reminders.cjs` a `NODE_PATH=/cesta/k/node_modules node tests/reminders-ui.cjs` (jsdom 26.1.0).
Živý Cron → Edge Function vrátil HTTP 200, neautorizovaný požadavek HTTP 401.
Transakční SQL test ověřil RLS izolaci a unikátní rezervaci doručení, bez ponechání testovacích uživatelů.
Skutečné doručení push na zařízení je nutné dokončit přes tlačítko Zkušební oznámení po povolení uživatelem;
automatický prohlížeč není v pracovním prostředí dostupný.

Zdroje:
- https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/
- https://supabase.com/docs/guides/functions/schedule-functions
- https://supabase.com/docs/guides/functions/auth
- https://github.com/web-push-libs/web-push

### Optimalizace výběru připomínek

Migrace `20261107125445_due_reminders_only.sql` a Edge Function v2 jsou již nasazené.
Serverová RPC `mindtrack_claim_due_reminders` filtruje časové pásmo, splatnost, již hotové
zápisy a již rezervovaná odeslání přímo v Postgresu. V jediné transakci rezervuje dávku;
unikátní klíč chrání i proti souběžným voláním. Funkce je SECURITY INVOKER a spustit ji smí
pouze service_role. Klientská oprávnění se nerozšiřují.

Plné údaje odběru se nově načítají až těsně před odesláním. Při dvou připomínkách denně
jde běžně o 2 načtení namísto 1440 na uživatele a den (bez ručních testů a nastavení).
To je poměr počtu načtení, nikoliv měření úspory celkové účtované egress kvóty.
Prázdné běhy a konfigurace mají stále malou režii; počet minutových invokací se nemění.
Databáze zatím kontroluje rozvrhy lokálně; pro velmi velký provoz by následoval indexovaný
čas příštího odeslání nebo samostatná fronta.

Ověření: `node tests/dispatcher.cjs`; `tests/due-reminders.sql` běží v transakci s rollbackem.
SQL test použil 1005 syntetických účastníků: z 1005 odběrů vrátil pouze 1 splatný, včetně
odběru za původní hranicí 1000. Ověřil opakované volání bez duplicit, letní čas,
vynechání hotového spánku, expirované okno a postupné vybrání všech 1005 přes dávky.
Nejde o test doručení 1005 oznámení ani garanci takové kapacity v reálném provozu.

## v5.0.0 – spolehlivost a přehled výzkumu (build 20261107.1)

První otevření ukáže stručné instrukce; lze je znovu otevřít z patičky. Otázek zůstává pět.
Instrukce sjednocují rozsah sociálních aplikací a doporučují večerní zápis na konci dne
s možností pozdější opravy. Začátek/konec studie ani automatické ukončení připomínek se nepřidávají.

Zápisy a karty ukazují stav uložení/odeslání. Upload používá snímek fronty a potvrdí pouze
nezměněné verze; současné úpravy čekají na další běh. Mazání má vlastní verze, aby potvrzení
staršího požadavku nesmazalo novější požadavek. Neúspěšné uploady se zkoušejí znovu po 30 s
při otevřené aplikaci nebo po návratu připojení. Odesílání neblokuje běžné vyplňování.
Serverová RPC mění jen upravenou polovinu dne, takže další zařízení nepřepíše druhou polovinu.
Při současné úpravě stejné poloviny rozhoduje poslední přijatý zápis; nejde o živou spolupráci.

Rozepsané formuláře jsou v localStorage a přežijí zavření aplikace; nejsou součástí cloudové
obnovy. Zálohy JSON obsahují uložené záznamy. Kalendář ukazuje ranní a večerní dokončení
podle dne vyplňování; přehled nabízí 7/14/30 dní a počty odpovědí u průměrů.

`morning_recorded_at` / `evening_recorded_at` jsou časy posledního uložení dané části podle
zařízení (UTC; uživatelský čas není důvěryhodný serverový audit). `*_received_at` nastavuje
serverový trigger při přijetí změněné části. Starší řádky se zpětně nedatují. CSV obsahuje oba
časové údaje; data za den a následující noc zůstávají spárovaná stejně jako ve v4.

### Obnova účasti

Patička → Obnovení a záloha → Vytvořit nový obnovovací kód. Kód má 256 náhodných bitů;
server ukládá jen SHA-256 hash. Uživatel si kód musí uložit mimo prohlížeč. Nový kód nahradí
starý, ale neodpojí již propojená zařízení. Na novém zařízení nejprve obnov účast, teprve pak
vyplňuj. Zařízení s vlastní existující účastí se automaticky neslučuje s jinou osobou.
Obnova propojí novou ověřenou anonymní session s původním vlastníkem, bez e-mailu či hesla.
Přístup kontroluje RLS přes `mindtrack_owner()` a tabulku vazeb, kterou klient nemůže měnit.
Nikdy nestačí znát veřejný kód účastníka. Soukromý obnovovací kód opravňuje přístup k datům.
Bez předem vytvořeného kódu nelze ztracenou anonymní session obnovit.
Neodeslané záznamy vyžadují místní JSON zálohu. Odeslaná historie se načítá při otevření aplikace
(pokud není čekající upload) a ručně v dialogu obnovy. Obnovování zachovává místní čekající úpravy.
Připomínky jsou stále jeden serverový odběr na účastníka; jejich zapnutí na novém zařízení
nahradí předchozí odběr.

### Přehled autora

`research.html` poskytuje počty úplných dvojic a chybějících částí za 7/14/30 dní a CSV všech
odeslaných odpovědí s kódem účastníka. Nejde o nastavení délky studie; je to pouze filtr zobrazení.
Počty chybění začínají nejdříve dnem přihlášení k účasti. Přehled nevidí neodeslané místní odpovědi.

Vlastník projektu získá soukromý klíč v Supabase SQL Editoru:

```sql
select research_token from public.mindtrack_push_config where id = 1;
```

Klíč vlož pouze do chráněného přehledu. Nikdy ho nedávej do config.js, URL ani GitHubu.
Stránka klíč drží pouze v paměti po dobu načítání; data zůstávají v paměti do zamknutí/zavření.
Autorizaci ověřuje Edge Function, nikoli jen skrytý prvek UI. Správcovský klíč je čtecí oprávnění
ke všem výzkumným datům, oddělené od obnovovacích kódů účastníků. Pro rotaci v SQL Editoru:

```sql
update public.mindtrack_push_config
set research_token = gen_random_uuid()::text || gen_random_uuid()::text where id = 1;
```

### Aktualizace a ověření

Service worker nabídne novou verzi k potvrzení; rozepsané formuláře zůstanou uložené.
Offline odkazy z oznámení používají cache hlavní stránky i s query parametry. Výzkumná stránka
se do offline cache neukládá. Verze a build jsou v patičce.

Migrace `20261107131605_reliability_and_recovery.sql`, funkce `mindtrack-account` a změna
vlastnictví připomínek jsou nasazené. Frontend se nasadí sloučením PR.

Testy: core, check-in UI, sync-queue, research-ui, offline-update, reminders, reminders-ui,
reminders-sw a dispatcher. UI testy vyžadují jsdom 26.1.0 v NODE_PATH. SQL test ověřil vazbu
zařízení, izolaci jiné osoby, sloučení obou polovin a serverové časy. Živý test přes dvě
anonymní testovací session ověřil vytvoření kódu a obnovení původního vlastníka (HTTP 200);
chybný výzkumný klíč vrátil 401 a platný klíč 200. Oba testovací uživatelé byli odstraněni.
Vizuální test na skutečném telefonu a doručení oznámení ještě vyžadují kontrolu na zařízení;
Chromium v pracovním prostředí chybí.

Advisors: RLS bez klientské politiky u tabulky obnovovacích hashů je záměrné
([vysvětlení](https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy)).
Politiky anonymních účastníků jsou stále omezené vlastnictvím nebo autorizovanou vazbou zařízení
([kontrola](https://supabase.com/docs/guides/database/database-advisors?queryGroups=lint&lint=0012_auth_allow_anonymous_sign_ins)).
