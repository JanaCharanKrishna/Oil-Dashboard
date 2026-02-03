"use client";

import * as React from "react";

// Use ONE style of imports (relative) to avoid Vite alias issues
import ReportBuilder from "../components/reports/ReportBuilder";
import OutlierIntelligence from "../components/reports/OutlierIntelligence";
import AskReportChat from "../components/reports/AskReportChat";

export default function Reports() {
  const [report, setReport] = React.useState(null);

  React.useEffect(() => {
    console.log("REPORT UPDATED:", report);
  }, [report]);

  return (
    <div className="flex flex-col gap-8 px-4 lg:px-6">
      {/* Page Header */}
      <div>
        <h1 className="text-2xl font-semibold">Reports & Analytics</h1>
        <p className="text-sm text-muted-foreground">
          Operational intelligence, anomaly detection, and AI-generated reports
        </p>
      </div>

      {/* 1) Report Builder */}
      <ReportBuilder report={report} onReportGenerated={setReport} />

      {/* 2) Outlier Intelligence */}
      <OutlierIntelligence report={report} />

      {/* 3) Ask the Report */}
      <AskReportChat report={report} />
    </div>
  );
}
