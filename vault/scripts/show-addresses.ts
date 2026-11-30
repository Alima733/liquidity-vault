/**
 * Неделя 8. Печатает адреса всех аккаунтов vault и ссылки на них в Solana Explorer.
 * Берёт программу и токен из app/src/vault-config.json (его пишет `yarn setup-demo`).
 *
 * Запуск:
 *   yarn show-addresses                 # адреса vault + карточка вашего кошелька
 *   yarn show-addresses <адрес кошелька> # карточка другого пользователя
 */
import { Keypair, PublicKey } from "@solana/web3.js";
import * as fs from "fs";
import * as os from "os";
import config from "../app/src/vault-config.json";

const explorer = (a: PublicKey | string) => `https://explorer.solana.com/address/${a.toString()}?cluster=devnet`;

function walletAddress(): PublicKey {
  const arg = process.argv[2];
  if (arg) return new PublicKey(arg);
  const file = (process.env.ANCHOR_WALLET ?? "~/.config/solana/id.json").replace(/^~/, os.homedir());
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(file, "utf8")))).publicKey;
}

const program = new PublicKey(config.programId);
const mint = new PublicKey(config.tokenMint);
const pda = (...seeds: Buffer[]) => PublicKey.findProgramAddressSync(seeds, program)[0];

const vaultState = pda(Buffer.from("vault"), mint.toBuffer());
const user = walletAddress();
const rows: [string, PublicKey][] = [
  ["Программа simple_vault ", program],
  ["TOKEN_A (mint)         ", mint],
  ["vault_state            ", vaultState],
  ["vault_token_account    ", pda(Buffer.from("vault_tokens"), mint.toBuffer())],
  ["share_mint             ", pda(Buffer.from("share_mint"), mint.toBuffer())],
  [`user_card (${user.toBase58().slice(0, 4)}…)   `, pda(Buffer.from("user_card"), vaultState.toBuffer(), user.toBuffer())],
];
for (const [name, key] of rows) console.log(`${name} ${key.toBase58()}\n${" ".repeat(24)} ${explorer(key)}`);
console.log("\nuser_card появится в Explorer только после create_user_card (yarn create-card или кнопка на сайте).");
