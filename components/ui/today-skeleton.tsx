"use client";

const SKELETON_ROWS = [
  { titleW: "48%", tagW: "44px", hasSubtask: true },
  { titleW: "62%", tagW: "36px", hasSubtask: true },
  { titleW: "56%", tagW: "50px", hasSubtask: true },
  { titleW: "68%", tagW: "30px", hasSubtask: true },
  { titleW: "52%", tagW: "46px", hasSubtask: false },
  { titleW: "58%", tagW: "42px", hasSubtask: true },
];

export function TodaySkeleton() {
  return (
    <div className="today-skeleton" aria-hidden="true">
      {/* Top date header + 3 circular actions */}
      <header className="today-skel-header">
        <div className="today-skel-date">
          <span className="skel-bar today-skel-weekday" />
          <span className="skel-bar today-skel-daymonth" />
        </div>
        <div className="today-skel-actions">
          <span className="skel-circle" />
          <span className="skel-circle" />
          <span className="skel-circle" />
        </div>
      </header>

      {/* Momentum summary card + quick habits tray */}
      <div className="today-skel-summary">
        <div className="today-skel-momentum">
          <div className="today-skel-momentum-top">
            <span className="skel-bar" style={{ width: "36%", height: "13px" }} />
            <span className="skel-bar" style={{ width: "26%", height: "12px" }} />
          </div>
          <span className="skel-bar" style={{ width: "28%", height: "20px", marginBottom: "12px" }} />
          <div className="today-skel-progress">
            <span className="today-skel-progress-fill" />
          </div>
        </div>
        <div className="today-skel-habits">
          <span className="skel-pill" style={{ width: "126px" }} />
          <span className="skel-pill" style={{ width: "68px" }} />
          <span className="skel-pill" style={{ width: "78px" }} />
        </div>
      </div>

      {/* Filter & Sort toolbar */}
      <div className="today-skel-toolbar">
        <span className="skel-pill" style={{ width: "92px", height: "30px" }} />
        <span className="skel-pill" style={{ width: "86px", height: "30px" }} />
      </div>

      {/* Time group heading */}
      <div className="today-skel-group-head">
        <span className="skel-bar" style={{ width: "104px", height: "12px" }} />
      </div>

      {/* Stacked task cards */}
      <div className="today-skel-list">
        {SKELETON_ROWS.map((row, idx) => (
          <div key={idx} className="today-skel-card">
            <span className="today-skel-dot" />
            <span className="skel-bar today-skel-title" style={{ width: row.titleW }} />
            {row.hasSubtask && <span className="today-skel-subtask-pill" />}
            <span className="today-skel-spacer" />
            <span className="skel-bar today-skel-tag" style={{ width: row.tagW }} />
            <span className="today-skel-check" />
          </div>
        ))}
      </div>
    </div>
  );
}
