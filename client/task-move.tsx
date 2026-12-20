import { useState } from "react";
import { View } from "react-native";
import { useRpc } from "@getpaseo/plugin/client";
import type { PluginTheme } from "@getpaseo/plugin";
import { useQuery } from "@tanstack/react-query";
import type { z } from "zod";
import * as rpc from "../shared/rpc";
import type { Project, Status, Task } from "../shared/model";
import { enabledStatuses, laneName } from "../shared/lanes";
import { Modal } from "./modal";
import { Actions, Button, Choices, Label, Notice, Theme, font, message, space } from "./ui";
import { CheckRow } from "./wrapup";
import { t, tn } from "../shared/i18n";

export type MoveResult = z.infer<typeof rpc.moveTaskProject.output>;

/** The lane a moved card lands in: its own when the target has it, else the target's first (TASK-MOVE-PROJECT-SPEC §2). */
export function defaultLane(target: Pick<Project, "lanes">, status: Status): Status {
  const lanes = enabledStatuses(target);
  return lanes.includes(status) ? status : lanes[0];
}

/** Moves a card to another project with its ideas and the memory it alone sourced (TASK-MOVE-PROJECT-SPEC). */
export function MoveTaskDialog({
  task,
  projects,
  theme,
  onClose,
  onMoved,
}: {
  task: Task;
  projects: readonly Project[];
  theme: PluginTheme;
  onClose(): void;
  onMoved(result: MoveResult, target: Project): void;
}) {
  const move = useRpc(rpc.moveTaskProject),
    checkMove = useRpc(rpc.moveTaskProjectCheck);
  const check = useQuery({
    queryKey: ["flowly", "move-project-check", task.id],
    queryFn: () => checkMove({ id: task.id }),
    staleTime: 0,
  });
  const data = check.data;
  const targets = projects.filter((p) => p.id !== task.projectId && !p.archivedAt);
  const [targetId, setTargetId] = useState(""),
    [lane, setLane] = useState<Status | "">(""),
    [pending, setPending] = useState(false),
    [error, setError] = useState("");
  const target = targets.find((p) => p.id === targetId);
  const status = target ? (lane && enabledStatuses(target).includes(lane) ? lane : defaultLane(target, task.status)) : null;
  const detach = !!target && !!data?.targets.find((x) => x.projectId === target.id)?.detach;
  const blocked = !!data?.blockers.length;
  async function confirm() {
    if (!target || !status || !data) return;
    setPending(true);
    setError("");
    try {
      onMoved(await move({ id: task.id, revision: data.revision, projectId: target.id, status }), target);
    } catch (e) {
      setError(message(e));
      setPending(false);
      // A stale revision or a new blocker: read the check again, keeping the chosen project and lane.
      void check.refetch();
    }
  }
  return (
    <Modal
      open
      title={t("Move “{title}” to another project?", { title: task.title })}
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
    >
      <Modal.Content>
        <Theme.Provider value={theme}>
          <View style={{ gap: 12 }}>
            <Choices
              title={t("Project")}
              value={targetId}
              options={targets.map((p) => ({ value: p.id, label: p.title }))}
              onChange={(id) => {
                setTargetId(id);
                setLane("");
              }}
            />
            {target && status && (
              <Choices
                title={t("Lane")}
                value={status}
                options={enabledStatuses(target).map((s) => ({ value: s, label: laneName(target, s) }))}
                onChange={setLane}
              />
            )}
            {check.isPending ? (
              <Label muted>{t("Checking the card…")}</Label>
            ) : check.error ? (
              <Notice>{message(check.error)}</Notice>
            ) : (
              <View style={{ gap: space[2] }}>
                {!!data!.ideas && <Label muted size={font.sm}>{tn(data!.ideas, "{n} idea moves with it.", "{n} ideas move with it.")}</Label>}
                {!!data!.notes && <Label muted size={font.sm}>{tn(data!.notes, "{n} memory note moves with it.", "{n} memory notes move with it.")}</Label>}
                {!!data!.notesKept && (
                  <Label muted size={font.sm}>
                    {tn(data!.notesKept, "{n} memory note stays: other cards also learned it.", "{n} memory notes stay: other cards also learned them.")}</Label>
                )}
                {!!data!.links && <Label muted size={font.sm}>{tn(data!.links, "{n} link to a card of this project is removed.", "{n} links to cards of this project are removed.")}</Label>}
                {detach && (
                  <Label muted size={font.sm}>
                    {t("The card leaves its workspace. Its sessions stay in Paseo under the old project and are no longer listed on the card.")}</Label>
                )}
                {data!.blockers.map((text) => (
                  <CheckRow key={text} tone="block" text={text} />
                ))}
              </View>
            )}
            {error && <Notice>{error}</Notice>}
            <Actions>
              <Button quiet disabled={pending} onPress={onClose}>
                {t("Cancel")}</Button>
              <Button icon="FolderOpen" disabled={pending || !data || blocked || !target} onPress={() => void confirm()}>
                {pending ? t("Moving…") : t("Move")}
              </Button>
            </Actions>
          </View>
        </Theme.Provider>
      </Modal.Content>
    </Modal>
  );
}
