/** A student's all-tasks page on Student progress, where work is reviewed. */
export const studentProgressHref = (student: { id: string; cohort: string }) =>
  `/admin/sirah/progress?${new URLSearchParams({ cohort: student.cohort, student: student.id })}`;
