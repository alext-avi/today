import React, { useState } from "react";
import { View, Text, ScrollView } from "react-native";
import { useTheme } from "./Theme";
import { Button, Toggle } from "./Controls";
import type { EventRow } from "../diary";
export function Diagnostics({
  events,
  busy,
  inspect,
}: {
  events: EventRow[];
  busy: boolean;
  inspect: () => void;
}) {
  const { s, ink, warning: warningColor } = useTheme();
  const [issues, setIssues] = useState(false);
  const [source, setSource] = useState("All");
  const clientIssue = (e: EventRow) =>
    !!e.clientResult &&
    !["decoded", "timeline", "superseded"].includes(e.clientResult);
  const rows = events.filter(
    (e) =>
      (source === "All" || source === e.source) &&
      (!issues || e.status >= 400 || e.status === 204 || clientIssue(e)),
  );
  return (
    <>
      <Text style={s.small}>
        Latest 100 events · up to 7 days. No food, prompts or nutrition values.
      </Text>
      <ScrollView
        horizontal
        contentContainerStyle={{ gap: 8 }}
        showsHorizontalScrollIndicator={false}
      >
        {["All", ...new Set(events.map((e) => e.source))].map((t) => (
          <Button
            key={t}
            text={t}
            muted={source !== t}
            press={() => setSource(t)}
          />
        ))}
      </ScrollView>
      <Toggle text="Issues only" value={issues} change={setIssues} />
      <Button
        text="Refresh diagnostics"
        muted
        disabled={busy}
        press={inspect}
      />
      {!busy && !rows.length && <Text style={s.body}>No matching events.</Text>}
      {rows.map((e, i) => (
        <View style={[s.box, { gap: 6 }]} key={e.id + i}>
          <View style={s.row}>
            <Text style={[s.bold, { flex: 1 }]}>
              {e.source} · {e.operation}
            </Text>
            <Text
              style={[s.bold, { color: e.status >= 400 ? warningColor : ink }]}
            >
              {e.status === 304
                ? "Cached"
                : e.status === 204
                  ? "Unavailable"
                  : e.status}
            </Text>
          </View>
          <Text style={s.small} selectable>
            {new Date(e.at).toLocaleString()} ·{" "}
            {e.clientResult ? "Server " : ""}
            {e.duration} ms · {e.id.slice(0, 8)}
          </Text>
          {e.clientResult && (
            <Text
              style={[s.small, clientIssue(e) && { color: warningColor }]}
              selectable
            >
              {e.source === "widget" ? "Widget" : "App"} ·{" "}
              {e.clientResult.replaceAll("_", " ")} · {e.clientMs} ms
              {e.clientAt
                ? " · " + new Date(e.clientAt).toLocaleTimeString()
                : ""}
            </Text>
          )}
        </View>
      ))}
    </>
  );
}
