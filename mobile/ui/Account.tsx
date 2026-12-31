import React, { useEffect, useState } from "react";
import { Share, Text, View } from "react-native";
import {
  api,
  endpoint,
  preview,
  savedKeys,
  SignedOut,
  type Access,
  type Profile,
} from "../diary";
import { shortDate as date } from "../welcome";
import { useTheme } from "./Theme";
import { Button, Field, Toggle, confirm } from "./Controls";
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
type Props = {
  token: string;
  busy: boolean;
  run: (work: () => Promise<void>, wait?: boolean) => Promise<void>;
  error: string;
};
function useProfile(
  { token, run }: Props,
  loaded: (profile: Profile) => void | Promise<void>,
) {
  const [profile, setProfile] = useState<Profile | null>(null);
  // Waits for whatever is still running, such as the load of the page before.
  const load = () =>
    run(async () => {
      const next = await api<Profile>(token, "account");
      setProfile(next);
      await loaded(next);
    }, true);
  useEffect(() => void load(), []);
  return { profile, setProfile, load };
}
export function Connections({
  shown,
  setShown,
  ...props
}: Props & {
  shown: { id: string; key: string } | null;
  setShown: (next: { id: string; key: string } | null) => void;
}) {
  const { token, busy, run, error } = props;
  const { s } = useTheme();
  const [name, setName] = useState(""),
    [write, setWrite] = useState(false),
    [days, setDays] = useState<number | null>(30),
    [making, setMaking] = useState(false);
  const [saved, setSaved] = useState<Record<string, string>>({});
  const { profile, setProfile, load } = useProfile(props, async () =>
    setSaved(await savedKeys.read()),
  );
  if (!profile)
    return (
      <Button muted text="Load connections" disabled={busy} press={load} />
    );
  return (
    <>
      <View style={[s.box, { gap: 6 }]}>
        <Text style={s.bold}>Claude and ChatGPT</Text>
        <Text style={s.small}>
          Add this address there, then choose Continue with Apple. You don’t
          need a key.
        </Text>
        <Text style={s.body} selectable>
          {endpoint}/mcp
        </Text>
      </View>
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
            {(a.kind === "session" || a.usedAt > a.createdAt) &&
              " · Last used " + date(a.usedAt)}
            {a.expiresAt
              ? (a.expiresAt <= Date.now() ? " · Expired " : " · Expires ") +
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
                      setProfile(
                        await api<Profile>(token, "revoke_access", {
                          id: a.id,
                        }),
                      );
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
            Paste it into the tool as its bearer token. Anyone with this key can
            use it as you.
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
      {!making && (
        <Button
          muted
          text="Connect another tool"
          press={() => setMaking(true)}
        />
      )}
      {making && (
        <>
          <Text style={s.section}>New secret key</Text>
          <Text style={s.small}>
            Only for a tool that can’t use Continue with Apple. Give it the
            address above and this key.
          </Text>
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
                  await api<any>(token, "create_key", {
                    name: name.trim(),
                    write,
                    days,
                  }),
                );
                setName("");
                setMaking(false);
                setProfile(await api<Profile>(token, "account"));
              })
            }
          />
        </>
      )}
      {!!error && <Text style={s.warn}>{error}</Text>}
    </>
  );
}
export function Account({
  leave,
  ...props
}: Props & {
  leave: () => Promise<void>;
}) {
  const { token, busy, run, error } = props;
  const { s } = useTheme();
  const [first, setFirst] = useState(""),
    [last, setLast] = useState("");
  function fill(next: Profile) {
    setFirst(next.firstName ?? "");
    setLast(next.lastName ?? "");
  }
  const { profile, setProfile, load } = useProfile(props, fill);
  function show(next: Profile) {
    setProfile(next);
    fill(next);
  }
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
              await api(token, "sign_out", {});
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
            show(
              await api<Profile>(token, "profile", {
                firstName: first,
                lastName: last,
              }),
            ),
          )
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
                await api(token, "delete_account", {
                  confirm: "delete my account",
                });
                await leave();
              }, true),
          )
        }
      />
    </>
  );
}
