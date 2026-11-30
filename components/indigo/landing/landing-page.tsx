import Link from "next/link";
import Image from "next/image";
import { Nav } from "../nav";
import { Footer } from "../footer";
import { WhenRegistrationOpen } from "../registration-status";
import { liveLinks, type SiteLinks } from "../site-links";
import { HomeMotion } from "./home-motion";
import s from "./home-redesign.module.css";

const values = [
  { icon: "✧", title: "Grounded in revelation", text: "Learn with the Qur’an and the prophetic example at the heart of the journey." },
  { icon: "◌", title: "Learning that leads to action", text: "Explore ideas and methods you can carry into your family, community and life." },
  { icon: "◇", title: "A community with purpose", text: "Grow alongside Muslims from around the world, united by a desire to serve." },
];
const steps = [
  { title: "Find your path", text: "Explore our courses and find the learning journey that speaks to you." },
  { title: "Learn together", text: "Join live teaching, discussion and questions with your learning community." },
  { title: "Put knowledge into practice", text: "Take what you learn beyond the classroom and into the world around you." },
];

export function LandingPage({ site = liveLinks }: { site?: SiteLinks }) {
  return (
    <div className={s.page} data-home>
      <a className={s.skip} href="#main">Skip to content</a>
      <Nav site={site} />
      <main id="main">
        <section className={s.hero}>
          <div className={s.heroArt} data-home-art aria-hidden="true"><span /><span /><span /></div>
          <div className={s.wrap + " " + s.heroInner}>
            <div className={s.heroCopy}>
              <p className={s.eyebrow}><span /> The Global Awakening</p>
              <h1>Knowledge that <em>awakens.</em><br />Faith that leads.</h1>
              <p className={s.heroText}>A global learning community rooted in faith, inspired by the prophetic example, and committed to meaningful change.</p>
              <div className={s.actions}><a className={s.primary} href="#courses">Explore courses</a><Link className={s.textLink} href={site.about}>Discover our mission</Link></div>
            </div>
            <div className={s.heroNote}><span>LEARN WITH PURPOSE</span><p>Rooted in faith.<br />Made for life.</p></div>
          </div>
          <div className={s.heroBottom}><span>FAITH · KNOWLEDGE · ACTION</span><span>SCROLL TO EXPLORE</span></div>
        </section>

        <section id="courses" className={s.courses + " " + s.section}>
          <div className={s.wrap}>
            <div className={s.sectionHead} data-home-reveal><div><p className={s.label}>01 / LEARN WITH US</p><h2>Knowledge for a<br /><em>life of purpose.</em></h2></div><p>Go deeper than information. Explore the prophetic example and discover its meaning for the challenges of today.</p></div>
            <div className={s.courseGrid}>
              <article className={s.featureCard} data-home-reveal>
                <div className={s.courseImage}><Image src="/redesign/seerah-poster-792.webp" alt="Sīrah: Beyond Chronology course artwork" fill sizes="(min-width: 900px) 40vw, 100vw" /></div>
                <div className={s.courseBody}><p className={s.cardLabel}>THE FLAGSHIP PROGRAMME <span>LIVE TEACHING</span></p><h3>Sīrah <em>Beyond Chronology</em></h3><p>Study the life of the Prophet, peace be upon him, through his decisions, leadership and the community he built.</p><div className={s.cardBottom}><span>12-month programme · Discussion &amp; Q&amp;A</span><Link href={site.seerah}>Explore the course</Link></div></div>
              </article>
              <article className={s.secondaryCard} data-home-reveal><p className={s.cardLabel}>LEADERSHIP FROM SĪRAH</p><div className={s.courseMark} aria-hidden="true">✳</div><h3>Prophetic Strategies <em>and Planning</em></h3><p>Explore prophetic governance, foresight and decision-making with Sheikh Abdullah.</p><div className={s.cardBottom}><span>Ongoing cohort</span><a href="mailto:admin@tgaawakening.com?subject=Course%20enquiry%3A%20Prophetic%20Strategies%20and%20Planning">Ask about this course</a></div></article>
            </div>
          </div>
        </section>

        <section id="mission" className={s.values + " " + s.section}><div className={s.wrap}><div className={s.sectionHead} data-home-reveal><div><p className={s.label}>02 / WHY TGA</p><h2>Faith at the centre.<br /><em>Purpose in every step.</em></h2></div><p>We believe learning can awaken the mind, strengthen character and inspire service to others.</p></div><div className={s.valueGrid}>{values.map((v) => <article className={s.value} key={v.title} data-home-reveal><span className={s.valueIcon} aria-hidden="true">{v.icon}</span><h3>{v.title}</h3><p>{v.text}</p></article>)}</div></div></section>

        <section className={s.journey + " " + s.section}><div className={s.wrap + " " + s.journeyLayout}><div data-home-reveal><p className={s.label}>03 / YOUR JOURNEY</p><h2>Begin with a question.<br /><em>Grow with intention.</em></h2><p className={s.journeyIntro}>Every meaningful journey begins with a first step. We’re here to help you take yours.</p><Link className={s.darkLink} href={site.seerah}>Find your course</Link></div><div className={s.steps}>{steps.map((step, i) => <article key={step.title} className={s.step} data-home-reveal><span>0{i + 1}</span><div><h3>{step.title}</h3><p>{step.text}</p></div></article>)}</div></div></section>

        <section id="projects" className={s.community + " " + s.section}><div className={s.wrap + " " + s.communityLayout}><div className={s.communityImage} data-home-reveal><Image src="/images/mission/online-learning.webp" alt="Learning together online" fill sizes="(min-width: 900px) 45vw, 100vw" /></div><div data-home-reveal><p className={s.label}>04 / OUR COMMUNITY</p><h2>Learning is better <em>together.</em></h2><p>From live teaching and discussion to a global community of learners, TGA is a place to grow in knowledge and carry it forward together.</p><div className={s.communityStats}><div><strong>200+</strong><span>students</span></div><div><strong>10+</strong><span>countries</span></div><div><strong>15+</strong><span>courses</span></div></div><Link className={s.darkLink} href={site.about}>Get to know TGA</Link></div></div></section>

        <section className={s.cta}><div className={s.wrap + " " + s.ctaInner} data-home-reveal><div><p className={s.label}>YOUR NEXT CHAPTER</p><h2>Let’s learn, grow<br /><em>and build together.</em></h2><p>Wherever you are in the world, there’s a place for you here.</p></div><WhenRegistrationOpen fallback={<Link className={s.primary} href={site.seerah}>Explore the course</Link>}><Link className={s.primary} href={site.register}>Begin your journey</Link></WhenRegistrationOpen></div></section>
      </main>
      <Footer site={site} />
      <HomeMotion />
    </div>
  );
}
