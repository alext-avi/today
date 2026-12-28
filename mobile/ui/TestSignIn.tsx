import React from "react";
import { Button } from "./Controls";
import type { Session } from "../diary";
// Only in an app built for a Worker on this computer. See SignIn.tsx.
const people = { "test-one": "Test One", "test-two": "Test Two" };
async function session(person: string): Promise<Session> {
  const stopped = "Run npm run test-login on this computer first.";
  const response = await fetch("http://127.0.0.1:8790/test/session", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      person,
      zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    }),
  }).catch(() => {
    throw Error(stopped);
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.error ?? stopped);
  const { token, widget, targets, log, favorite } = data;
  return { token, widget, targets, log, favorite, created: data.created };
}
export function TestSignIn({
  disabled,
  go,
}: {
  disabled: boolean;
  go: (get: () => Promise<Session>) => void;
}) {
  return (
    <>
      {Object.entries(people).map(([id, name]) => (
        <Button
          key={id}
          muted
          text={"Sign in as " + name}
          disabled={disabled}
          press={() => go(() => session(id))}
        />
      ))}
    </>
  );
}
