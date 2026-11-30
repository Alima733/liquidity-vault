/**
 * Неделя 11, шаг 4: открыть вручную, со своего кошелька, одну позицию в своём CLMM-пуле,
 * чтобы в пуле появилась ликвидность (иначе на неделе 12 vault'у нечего обменивать).
 *
 * Берёт адреса из devnet-pool.json (его создаёт `yarn create-pool`).
 *
 * Запуск:
 *   yarn open-position                 # диапазон цен 0.5 – 2, 10 000 TOKEN_A
 *   yarn open-position 0.8 1.25 5000   # нижняя цена, верхняя цена, сколько TOKEN_A
 *
 * Кошелёк: ANCHOR_WALLET или ~/.config/solana/id.json. RPC: DEVNET_RPC или публичный devnet.
 *
 * Код собран по примеру из tests/raydium.ts (там же эта операция проверена на devnet).
 */
import { Connection, Keypair } from "@solana/web3.js";
import { Raydium, DEV_API_URLS, TxVersion, TickUtils } from "@raydium-io/raydium-sdk-v2";
import { BN } from "@coral-xyz/anchor";
import Decimal from "decimal.js";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

const RPC_URL = process.env.DEVNET_RPC ?? "https://api.devnet.solana.com";
const UNIT = 1_000_000; // decimals = 6
const POOL_FILE = path.join(__dirname, "..", "devnet-pool.json");

function loadWallet(): Keypair {
  const keyPath = process.env.ANCHOR_WALLET ?? path.join(os.homedir(), ".config", "solana", "id.json");
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(keyPath, "utf-8"))));
}

async function main() {
  const priceLower = Number(process.argv[2] ?? 0.5);
  const priceUpper = Number(process.argv[3] ?? 2);
  const amountA = Number(process.argv[4] ?? 10_000);
  if (!(priceLower > 0 && priceUpper > priceLower)) throw new Error("Нужно: 0 < нижняя цена < верхняя цена");
  if (!(amountA > 0)) throw new Error("Сумма TOKEN_A должна быть больше нуля");
  if (!fs.existsSync(POOL_FILE)) throw new Error("Нет devnet-pool.json. Сначала выполните: yarn create-pool");

  const pool = JSON.parse(fs.readFileSync(POOL_FILE, "utf-8"));
  const owner = loadWallet();
  const connection = new Connection(RPC_URL, "confirmed");
  console.log("Кошелёк:", owner.publicKey.toBase58());
  console.log("Пул    :", pool.poolId);

  const raydium = await Raydium.load({
    owner,
    connection,
    cluster: "devnet",
    disableFeatureCheck: true,
    disableLoadToken: true,
    blockhashCommitment: "finalized",
    urlConfigs: DEV_API_URLS,
  });

  const { poolInfo, poolKeys } = await raydium.clmm.getPoolInfoFromRpc(pool.poolId);
  console.log("Текущая цена пула:", poolInfo.price);

  // Цена → тик (Raydium сам округляет до шага тиков пула)
  const tickAt = (price: number) =>
    TickUtils.getPriceAndTick({ poolInfo, price: new Decimal(price), baseIn: true }).tick;
  const tickLower = tickAt(priceLower);
  const tickUpper = tickAt(priceUpper);
  console.log(`Диапазон: цены ${priceLower} – ${priceUpper}, тики ${tickLower} – ${tickUpper}`);

  const lp = await raydium.clmm.openPositionFromBase({
    poolInfo,
    poolKeys,
    tickLower,
    tickUpper,
    base: "MintA",
    baseAmount: new BN(Math.round(amountA * UNIT)),
    otherAmountMax: new BN(Math.round(amountA * 2 * UNIT)), // максимум TOKEN_B, который готовы отдать
    ownerInfo: { useSOLBalance: false },
    nft2022: true,
    txVersion: TxVersion.V0,
  } as any);
  const { txId } = await lp.execute({ sendAndConfirm: true });

  const personalPosition = String((lp.extInfo as any).personalPosition);
  const nftMint = String((lp.extInfo as any).nftMint ?? "");
  console.log("\nПозиция открыта.");
  console.log("  personalPosition:", personalPosition);
  if (nftMint) console.log("  NFT позиции     :", nftMint);
  console.log("  Tx:", `https://explorer.solana.com/tx/${txId}?cluster=devnet`);

  // Дописываем в devnet-pool.json (файл в .gitignore) — пригодится для README
  pool.walletPosition = { priceLower, priceUpper, tickLower, tickUpper, amountA, personalPosition, nftMint, tx: txId };
  fs.writeFileSync(POOL_FILE, JSON.stringify(pool, null, 2) + "\n");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
