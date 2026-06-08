import { expect, test } from "@playwright/test";

test("two users exchange a message and establish a video call", async ({ browser }) => {
  const aliceContext = await browser.newContext();
  const bobContext = await browser.newContext();
  const alice = await aliceContext.newPage();
  const bob = await bobContext.newPage();

  await alice.goto("/");
  await alice.getByLabel("Ваш ID").fill("alice");
  await alice.getByRole("button", { name: "Открыть Wassup" }).click();

  await bob.goto("/");
  await bob.getByLabel("Ваш ID").fill("bob");
  await bob.getByRole("button", { name: "Открыть Wassup" }).click();

  await expect(alice.getByRole("button", { name: /BO bob/i })).toBeVisible();
  await alice.getByRole("button", { name: /BO bob/i }).click();
  await alice.getByPlaceholder("Сообщение").fill("Привет");
  await alice.getByRole("button", { name: "Отправить" }).click();

  await bob.getByRole("button", { name: /AL alice/i }).click();
  await expect(bob.getByText("Привет")).toBeVisible();

  await alice.reload();
  await alice.getByLabel("Ваш ID").fill("alice");
  await alice.getByRole("button", { name: "Открыть Wassup" }).click();
  await alice.getByRole("button", { name: /BO bob/i }).click();
  await expect(alice.getByText("Привет")).toBeVisible();

  await alice.getByRole("button", { name: "Начать видеозвонок" }).click();
  await expect(bob.getByText("Входящий звонок от alice")).toBeVisible();
  await bob.getByRole("button", { name: "Принять" }).click();
  await expect(alice.getByRole("button", { name: "Завершить звонок" })).toBeVisible();
  await expect
    .poll(() =>
      bob.locator("video").first().evaluate((video) => Boolean((video as HTMLVideoElement).srcObject)),
    )
    .toBe(true);
  await bob.getByRole("button", { name: "Показать свою камеру крупно" }).click();
  await expect(
    bob.getByRole("button", { name: "Показать свою камеру крупно" }),
  ).toHaveClass(/main/);

  await alice.getByRole("button", { name: "Завершить звонок" }).click();
  await expect(bob.getByText("Собеседник завершил звонок")).toBeVisible();

  await aliceContext.close();
  await bobContext.close();
});
