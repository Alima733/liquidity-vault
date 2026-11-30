/**
 * Недели 9–10. Депозит, вывод и статус vault из терминала (кошелёк ~/.config/solana/id.json).
 *
 *   npx ts-node scripts/vault-user.ts status
 *   npx ts-node scripts/vault-user.ts deposit 100      # внести 100 TOKEN_A
 *   npx ts-node scripts/vault-user.ts withdraw 40      # вернуть 40 shares и забрать токены
 *
 * Нужна карточка (yarn create-card). Если токенов не хватает, а кошелёк — mint authority
 * TOKEN_A (то есть тот, кто делал yarn setup-demo), скрипт сам допечатает недостающее.
 */
import * as anchor from "@coral-xyz/anchor";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createMintToInstruction,
  getAccount,
  getAssociatedTokenAddressSync,
  getMint,
} from "@solana/spl-token";
import { PublicKey, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import idl from "../app/src/idl/simple_vault.json";
import config from "../app/src/vault-config.json";
import { devnetConnection, errorText, loadAdmin } from "./devnet";

const explorerTx = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;

/** "100.5" → 100500000 (для 6 знаков). Без float, чтобы не терять копейки. */
function parseUnits(text: string, decimals: number): anchor.BN {
  if (!/^\d+(\.\d+)?$/.test(text)) throw new Error(`Сумма должна быть числом, например 100 или 100.5, а не "${text}"`);
  const [whole, frac = ""] = text.split(".");
  if (frac.length > decimals) throw new Error(`Не больше ${decimals} знаков после точки`);
  const value = new anchor.BN(whole + frac.padEnd(decimals, "0"));
  if (value.isZero()) throw new Error("Сумма должна быть больше нуля");
  return value;
}

const fmt = (value: anchor.BN | bigint, decimals: number) => {
  const s = value.toString().padStart(decimals + 1, "0");
  const whole = s.slice(0, s.length - decimals);
  const frac = s.slice(s.length - decimals).replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole;
};

async function main() {
  const [mode, amountText] = process.argv.slice(2);
  if (!["status", "deposit", "withdraw"].includes(mode ?? "")) {
    throw new Error("Команда: status | deposit <сумма> | withdraw <shares>");
  }

  const user = loadAdmin();
  const connection = await devnetConnection();
  const provider = new anchor.AnchorProvider(connection, new anchor.Wallet(user), { commitment: "confirmed" });
  const program = new anchor.Program(idl as anchor.Idl, provider);

  const tokenMint = new PublicKey(config.tokenMint);
  const pda = (...seeds: Buffer[]) => PublicKey.findProgramAddressSync(seeds, program.programId)[0];
  const vaultState = pda(Buffer.from("vault"), tokenMint.toBuffer());
  const vaultTokenAccount = pda(Buffer.from("vault_tokens"), tokenMint.toBuffer());
  const shareMint = pda(Buffer.from("share_mint"), tokenMint.toBuffer());
  const userCard = pda(Buffer.from("user_card"), vaultState.toBuffer(), user.publicKey.toBuffer());
  const userToken = getAssociatedTokenAddressSync(tokenMint, user.publicKey);
  const userShare = getAssociatedTokenAddressSync(shareMint, user.publicKey);

  const tokenInfo = await getMint(connection, tokenMint);
  const shareInfo = await getMint(connection, shareMint);
  const td = tokenInfo.decimals;
  const sd = shareInfo.decimals;

  // Создаём токен-аккаунты кошелька, если их ещё нет (идемпотентно: повтор безопасен)
  const prep = new Transaction().add(
    createAssociatedTokenAccountIdempotentInstruction(user.publicKey, userToken, user.publicKey, tokenMint),
    createAssociatedTokenAccountIdempotentInstruction(user.publicKey, userShare, user.publicKey, shareMint)
  );
  await sendAndConfirmTransaction(connection, prep, [user]);

  const show = async (title: string) => {
    const vault: any = await (program.account as any).vaultState.fetch(vaultState);
    const card: any = await (program.account as any).userCard.fetch(userCard).catch(() => null);
    const tokens = (await getAccount(connection, userToken)).amount;
    const shares = (await getAccount(connection, userShare)).amount;
    console.log(`\n--- ${title} ---`);
    console.log(`vault: токенов ${fmt(vault.totalTokens, td)}, shares выпущено ${fmt(vault.totalShares, sd)}, режим ${vault.inMarket ? "в рынке" : "обычный"}`);
    if (!vault.totalShares.isZero()) {
      const price = vault.totalTokens.mul(new anchor.BN(1_000_000)).div(vault.totalShares);
      console.log(`цена 1 share ≈ ${fmt(price, 6)} токена`);
    }
    console.log(`у вас: TOKEN_A ${fmt(tokens, td)}, shares ${fmt(shares, sd)}`);
    console.log(card ? `карточка: внесено ${fmt(card.deposited, td)}, shares ${fmt(card.shares, sd)}` : "карточки нет (yarn create-card)");
  };

  if (mode === "status") return show("Статус");
  if (!amountText) throw new Error(`Укажите сумму: ${mode} <число>`);

  await show("До");

  if (mode === "deposit") {
    const amount = parseUnits(amountText, td);
    const have = new anchor.BN((await getAccount(connection, userToken)).amount.toString());
    if (have.lt(amount)) {
      if (!tokenInfo.mintAuthority?.equals(user.publicKey)) {
        throw new Error("Не хватает TOKEN_A, а печатать его этим кошельком нельзя");
      }
      const missing = amount.sub(have);
      await sendAndConfirmTransaction(
        connection,
        new Transaction().add(createMintToInstruction(tokenMint, userToken, user.publicKey, BigInt(missing.toString()))),
        [user]
      );
      console.log(`Допечатано ${fmt(missing, td)} TOKEN_A себе`);
    }
    const sig = await program.methods
      .deposit(amount)
      .accounts({
        vaultState, userCard, vaultTokenAccount, shareMint,
        userTokenAccount: userToken, userShareAccount: userShare, user: user.publicKey,
      } as any)
      .rpc();
    console.log("\nДепозит:", explorerTx(sig));
  } else {
    const shares = parseUnits(amountText, sd);
    const sig = await program.methods
      .withdraw(shares)
      .accounts({
        vaultState, userCard, vaultTokenAccount, shareMint,
        userTokenAccount: userToken, userShareAccount: userShare, user: user.publicKey,
      } as any)
      .rpc();
    console.log("\nВывод:", explorerTx(sig));
  }

  await show("После");
}

main().catch((e) => {
  console.error(errorText(e));
  process.exit(1);
});
