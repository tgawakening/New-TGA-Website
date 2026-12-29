import AdminLogoutButton from "@/components/admin/admin-logout-button";
import { BrandLogo } from "@/components/brand-logo";
import shell from "@/components/sirah/admin-shell.module.css";
import tiles from "@/components/sirah/admin-overview.module.css";
import { ADMIN_COURSES } from "@/lib/admin/courses";
import styles from "./admin-course-home.module.css";

/** Admin home: one card per course (lib/admin/courses.ts). */
export function AdminCourseHome({ roleLabel, signedInAs }: { roleLabel: string; signedInAs: string }) {
  return (
    <div className={shell.main}>
      <header className={shell.header}>
        <BrandLogo alt="The Global Awakening" sizes="112px" className={styles.brandLogo} priority />
        <div className={shell.headerMeta}>
          <span className={shell.who}>
            <span className={shell.avatar} aria-hidden="true">{signedInAs.slice(0, 1).toUpperCase()}</span>
            <span className={shell.whoText}>
              <strong title={signedInAs}>{signedInAs}</strong>
              <span>Signed in</span>
            </span>
          </span>
          <span className={`${shell.badge} ${shell.SUPER_ADMIN}`}>{roleLabel}</span>
          <span className={shell.divider} aria-hidden="true" />
          <AdminLogoutButton />
        </div>
      </header>
      <section className="ga-admin-workspace-card">
        <div className="ga-admin-workspace-head">
          <div>
            <p className="ga-admin-kicker">Admin</p>
            <h1>All courses</h1>
            <p>Choose a course to manage.</p>
          </div>
        </div>
        <nav className={styles.grid} aria-label="Courses">
          {ADMIN_COURSES.map((course) => (
            <a key={course.href} href={course.href} className={tiles.tile}>
              <span className={styles.title}>{course.title}</span>
              <span className={tiles.hint}>{course.description}</span>
            </a>
          ))}
        </nav>
      </section>
    </div>
  );
}
