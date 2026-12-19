import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { z } from "zod";

export async function promptInitialAdmin() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error("Run first admin setup from an interactive terminal.");
  }

  let hidden = false;
  const output = new Writable({
    write(chunk, _encoding, done) {
      if (!hidden) process.stdout.write(chunk);
      done();
    },
  });
  const prompt = createInterface({
    input: process.stdin,
    output,
    terminal: true,
    historySize: 0,
  });
  const lines = prompt[Symbol.asyncIterator]();
  async function ask(label: string, secret = false) {
    hidden = secret;
    process.stdout.write(label);
    const line = await lines.next();
    if (secret) process.stdout.write("\n");
    if (line.done) throw new Error("Admin setup cancelled.");
    return line.value;
  }

  try {
    const name = (await ask("Admin name [System Admin]: ")).trim() || "System Admin";
    let email = (await ask("Admin email: ")).trim();
    while (!z.email().safeParse(email).success) {
      email = (await ask("Enter a valid admin email: ")).trim();
    }
    while (true) {
      const password = await ask("Admin password (at least 8 characters): ", true);
      if (password.trim().length < 8 || Buffer.byteLength(password) > 72) {
        console.log("Use at least 8 characters and at most 72 UTF-8 bytes.");
        continue;
      }
      if (password === await ask("Confirm admin password: ", true)) {
        return { name, email, password };
      }
      console.log("Passwords do not match. Try again.");
    }
  } finally {
    prompt.close();
  }
}
