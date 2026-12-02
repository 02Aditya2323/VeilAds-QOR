import "./styles.css";
import "./lib/api";
import { StrictMode, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Landing } from "./landing/Landing";
import { ViewerApp } from "./viewer/ViewerApp";
import { Spinner } from "./components/ui";

const Studio = lazy(() => import("./studio/Studio").then((m) => ({ default: m.Studio })));
const Judge = lazy(() => import("./judge/Judge").then((m) => ({ default: m.Judge })));

const fallback = (
  <div className="grid min-h-dvh place-items-center">
    <Spinner className="h-8 w-8 text-violet-300" />
  </div>
);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <Suspense fallback={fallback}>
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/app" element={<ViewerApp />} />
          <Route path="/studio/*" element={<Studio />} />
          <Route path="/judge" element={<Judge />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  </StrictMode>,
);
