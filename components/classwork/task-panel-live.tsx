"use client";

import { submitWork, studentReply } from "@/app/(app)/classes/actions";
import type { StudentTaskData } from "@/lib/classwork/student-task";
import { TaskPanel } from "./task-panel";

const ACTIONS = { submit: submitWork, reply: studentReply, audioHref: (id: string) => `/api/classwork/comments/${encodeURIComponent(id)}/audio`, markedHref: (id: string) => `/api/classwork/files/${encodeURIComponent(id)}/marked` };

export function TaskPanelLive({ data }: { data: StudentTaskData }) {
  return <TaskPanel data={data} actions={ACTIONS} />;
}
