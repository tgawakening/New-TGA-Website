/** The cards on the admin home (/admin). A new course is one new entry here. */
export type AdminCourse = { title: string; description: string; href: string };

export const ADMIN_COURSES: readonly AdminCourse[] = [
  {
    title: "Sīrah: Beyond Chronology",
    description: "Students, payments, scholarships and the classroom.",
    href: "/admin/sirah/overview",
  },
  {
    title: "Prophetic Strategies",
    description: "The main dashboard: orders, students, fee warriors and mission support.",
    href: "/admin?workspace=overview",
  },
  {
    title: "Gen-Mumin",
    description: "Registrations from the Gen-Mumin feed.",
    href: "/admin?workspace=overview&tab=genmumin",
  },
];
