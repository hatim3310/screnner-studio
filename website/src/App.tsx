import { Analytics } from '@vercel/analytics/react';
import { Header } from './components/Header';
import { Hero } from './components/Hero';
import { Stats } from './components/Stats';
import { Ticker } from './components/Ticker';
import { ViewportLab } from './components/ViewportLab';
import { Workflow } from './components/Workflow';
import { Features } from './components/Features';
import { Security } from './components/Security';
import { DownloadSection } from './components/DownloadSection';
import { Faq } from './components/Faq';
import { Footer } from './components/Footer';

export function App() {
  return (
    <>
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <Header />
      <main id="main">
        <Hero />
        <Stats />
        <Ticker />
        <ViewportLab />
        <Workflow />
        <Features />
        <Security />
        <DownloadSection />
        <Faq />
      </main>
      <Footer />
      <Analytics />
    </>
  );
}
