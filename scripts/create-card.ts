/**
 * Неделя 8. Создаёт «карточку пользователя» для вашего кошелька в демо-vault (create_user_card).
 * Повторный запуск закончится ошибкой: карточка у пользователя только одна.
 *
 * Запуск (из корня проекта): yarn create-card
 * Кошелёк: ANCHOR_WALLET или ~/.config/solana/id.json (тот, чьей карточкой будет аккаунт).
 */
import * as anchor from "@coral-xyz/anchor";
import { PublicKey } from "@solana/web3.js";
import idl from "../app/src/idl/simple_vault.json";
import config from "../app/src/vault-config.json";
import { devnetConnection, errorText, loadAdmin } from "./devnet";

async function main() {
  const user = loadAdmin();
  const connection = await devnetConnection();
  const provider = new anchor.AnchorProvider(connection, new anchor.Wallet(user), { commitment: "confirmed" });
  const program = new anchor.Program(idl as anchor.Idl, provider);

  const mint = new PublicKey(config.tokenMint);
  const [vaultState] = PublicKey.findProgramAddressSync([Buffer.from("vault"), mint.toBuffer()], program.programId);
  const [userCard] = PublicKey.findProgramAddressSync(
    [Buffer.from("user_card"), vaultState.toBuffer(), user.publicKey.toBuffer()],
    program.programId
  );

  const sig = await program.methods
    .createUserCard()
    .accounts({ vaultState, userCard, user: user.publicKey } as any)
    .rpc();
  console.log("Карточка:", userCard.toBase58());
  console.log("Tx      :", `https://explorer.solana.com/tx/${sig}?cluster=devnet`);
}

main().catch((e) => {
  console.error(errorText(e));
  process.exit(1);
});
