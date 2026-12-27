import React, { useEffect, useState } from "react";
import { Alert, Share, Text, View } from "react-native";
import { api, endpoint, preview, savedKeys, SignedOut } from "../diary";
import { useTheme } from "./Theme";
import { Button, Field, Toggle } from "./Controls";
type Access = {
  id: string;
  kind: "session" | "mcp" | "connection";
  name: string;
  write: boolean;
  createdAt: number;
  usedAt: number;
  expiresAt: number | null;
  current: boolean;
};
type Profile = {
  firstName: string | null;
  lastName: string | null;
  zone: string;
  access: Access[];
};
const date = (at: number) =>
  new Date(at).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
const kinds = {
  session: "Signed-in iPhone",
  mcp: "Secret key",
  connection: "Connected app",
};
const lifetimes: [string, number | null][] = [
  ["30 days", 30],
  ["1 year", 365],
  ["No expiry", null],
];
function confirm(title: string, body: string, act: string, then: () => void) {
  if (preview) {
    if (window.confirm(title)) then();
  } else
    Alert.alert(title, body, [
      { text: "Cancel" },
      { text: act, style: "destructive", onPress: then },
    ]);
}
export function Account({
  shown,
  setShown,
  token,
  busy,
  run,
  error,
  changed,
  leave,
}: {
  shown: { id: string; key: string } | null;
  setShown: (next: { id: string; key: string } | null) => void;
  token: string;
  busy: boolean;
  run: (work: () => Promise<void>, wait?: boolean) => Promise<void>;
  error: string;
  changed: () => Promise<void>;
  leave: () => Promise<void>;
}) {
  const { s } = useTheme();
  const [profile, setProfile] = useState<Profile | null>(null),
    [first, setFirst] = useState(""),
    [last, setLast] = useState("");
  const [name, setName] = useState(""),
    [write, setWrite] = useState(false),
    [days, setDays] = useState<number | null>(30);
  const [saved, setSaved] = useState<Record<string, string>>({});
  function show(next: Profile) {
    setProfile(next);
    setFirst(next.firstName ?? "");
    setLast(next.lastName ?? "");
  }
  const load = () =>
    run(async () => {
      show(await api<Profile>(token, "account"));
      setSaved(await savedKeys.read());
    });
  useEffect(() => void load(), []);
  const post = (route: string, body: unknown) => api<any>(token, route, body);
  const deviceZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const signOut = (
    <>
      <Text style={s.small}>
        Signing out clears your diary and any saved keys from this iPhone. The
        keys keep working until you revoke them.
      </Text>
      <Button
        muted
        text="Sign out"
        disabled={busy}
        press={() =>
          run(async () => {
            try {
              await post("sign_out", {});
            } catch (e) {
              if (e instanceof SignedOut) throw e;
              return confirm(
                "Sign out without a connection?",
                "Today couldn’t be reached. This iPhone will be cleared, but its access stays active until you revoke it from another iPhone or it goes unused for 180 days.",
                "Sign out",
                () => void run(leave, true),
              );
            }
            await leave();
          })
        }
      />
    </>
  );
  // Signing out must work offline, when the account can't load.
  if (!profile)
    return (
      <>
        <Button muted text="Load account" disabled={busy} press={load} />
        {!!error && <Text style={s.warn}>{error}</Text>}
        {signOut}
      </>
    );
  return (
    <>
      <View style={s.group}>
        <Field
          label="First name"
          value={first}
          set={setFirst}
          capitals="words"
        />
        <Field label="Last name" value={last} set={setLast} capitals="words" />
      </View>
      <Button
        text="Save name"
        disabled={busy}
        press={() =>
          run(async () =>
            show(await post("profile", { firstName: first, lastName: last })),
          )
        }
      />
      <Text style={s.body}>
        Your diary day follows {profile.zone.replaceAll("_", " ")} time.
      </Text>
      {!!deviceZone && deviceZone !== profile.zone && (
        <Button
          muted
          text={"Switch to " + deviceZone.replaceAll("_", " ")}
          disabled={busy}
          press={() =>
            run(async () => {
              show(await post("profile", { zone: deviceZone }));
              await changed();
            })
          }
        />
      )}
      <Text style={s.section}>Connections</Text>
      <Text style={s.small} selectable>
        Add {endpoint}/mcp to Claude or ChatGPT and choose Continue with Apple.
        For a client that can’t do that, make a secret key.
      </Text>
      {profile.access.map((a) => (
        <View
          key={a.id}
          testID={"access-" + a.name}
          style={[s.box, { gap: 6 }]}
        >
          <Text style={s.bold}>{a.name}</Text>
          <Text style={s.small}>
            {a.current ? "This iPhone" : kinds[a.kind]}
            {a.kind === "session"
              ? ""
              : a.write
                ? " · Can change your diary"
                : " · Read only"}
            {(a.kind === "session" ? " · Signed in " : " · Added ") +
              date(a.createdAt)}
            {" · Last used " + date(a.usedAt)}
            {a.expiresAt
              ? (a.expiresAt < Date.now() ? " · Expired " : " · Expires ") +
                date(a.expiresAt)
              : ""}
          </Text>
          {saved[a.id] && shown?.id !== a.id && (
            <Button
              muted
              text="Show saved key"
              press={() => setShown({ id: a.id, key: saved[a.id] })}
            />
          )}
          {!a.current && (
            <Button
              muted
              text={"Revoke " + a.name}
              disabled={busy}
              press={() =>
                confirm(
                  "Revoke " + a.name + "?",
                  "It loses access to your diary right away.",
                  "Revoke",
                  () =>
                    void run(async () => {
                      show(await post("revoke_access", { id: a.id }));
                      if (shown?.id === a.id) setShown(null);
                      if (saved[a.id]) {
                        await savedKeys.change(a.id);
                        setSaved(await savedKeys.read());
                      }
                    }, true),
                )
              }
            />
          )}
        </View>
      ))}
      {shown && (
        <View style={[s.box, { gap: 10 }]}>
          <Text style={s.bold}>Your secret key</Text>
          <Text style={s.body} selectable testID="secret-key">
            {shown.key}
          </Text>
          <Text style={s.small}>
            {saved[shown.id]
              ? "Saved in this iPhone’s Keychain."
              : "Copy it now. It can’t be shown again unless you save it."}{" "}
            Anyone with this key can use it as you.
          </Text>
          {!preview && !saved[shown.id] && (
            <Button
              text="Save in Keychain"
              disabled={busy}
              press={() =>
                run(async () => {
                  await savedKeys.change(shown.id, shown.key);
                  setSaved(await savedKeys.read());
                })
              }
            />
          )}
          {!preview && (
            <Button
              muted
              text="Share"
              press={() => void Share.share({ message: shown.key })}
            />
          )}
          <Button muted text="Done" press={() => setShown(null)} />
        </View>
      )}
      <Text style={s.section}>New secret key</Text>
      <Field label="Key name" value={name} set={setName} />
      <Toggle text="Can change my diary" value={write} change={setWrite} />
      <View style={s.group}>
        {lifetimes.map(([text, value]) => (
          <View key={text} style={s.fill}>
            <Button
              text={text}
              muted={days !== value}
              checked={days === value}
              press={() => setDays(value)}
            />
          </View>
        ))}
      </View>
      <Button
        text="Create key"
        disabled={busy || !name.trim()}
        press={() =>
          run(async () => {
            setShown(
              await post("create_key", { name: name.trim(), write, days }),
            );
            setName("");
            show(await api<Profile>(token, "account"));
          })
        }
      />
      {!!error && <Text style={s.warn}>{error}</Text>}
      {signOut}
      <Button
        muted
        text="Delete account"
        disabled={busy}
        press={() =>
          confirm(
            "Delete your account and diary?",
            "This can’t be undone. Every meal, goal, key and connection is deleted. Anything already saved to Apple Health stays there. You’ll need a new invite code to come back.",
            "Delete",
            () =>
              void run(async () => {
                await post("delete_account", { confirm: "delete my account" });
                await leave();
              }, true),
          )
        }
      />
    </>
  );
}
