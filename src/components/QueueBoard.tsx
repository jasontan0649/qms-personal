import type { CSSProperties } from "react";
import { queueStatusLabel } from "../app/queue";
import type { PublicDashboardQueue } from "../app/dashboard";

type QueueBoardProps = {
  called: PublicDashboardQueue[];
  waiting: PublicDashboardQueue[];
};

function queueCardStyle(color: string): CSSProperties {
  return { "--queue-group-color": color } as CSSProperties;
}

export function QueueBoard({ called, waiting }: QueueBoardProps) {
  return (
    <section className="queue-board" aria-label="Live queue display">
      <section className="queue-board-panel queue-board-panel--called" aria-labelledby="queue-called-heading">
        <header className="queue-board-panel__header">
          <h2 id="queue-called-heading">Called</h2>
          <span className="queue-board-count">{called.length}</span>
        </header>

        {called.length > 0 ? (
          <ol className="called-queue-list">
            {called.map((queue) => (
              <li
                className="called-queue-item"
                key={`${queue.queue_number}-${queue.service_group_id}`}
                style={queueCardStyle(queue.color_hex)}
              >
                <div className="called-queue-item__content">
                  <strong className="called-queue-item__number">{queue.queue_number}</strong>
                  <span className="called-queue-item__counter">{queue.counter_name || "Counter pending"}</span>
                  <span className="called-queue-item__status">{queueStatusLabel(queue.status)}</span>
                </div>
              </li>
            ))}
          </ol>
        ) : (
          <p className="queue-board-empty">No queue numbers have been called.</p>
        )}
      </section>

      <section className="queue-board-panel queue-board-panel--waiting" aria-labelledby="queue-waiting-heading">
        <header className="queue-board-panel__header">
          <h2 id="queue-waiting-heading">Waiting</h2>
          <span className="queue-board-count">{waiting.length}</span>
        </header>

        {waiting.length > 0 ? (
          <ol className="waiting-queue-grid">
            {waiting.map((queue) => (
              <li
                className="waiting-queue-item"
                key={`${queue.queue_number}-${queue.service_group_id}`}
                style={queueCardStyle(queue.color_hex)}
              >
                <strong>{queue.queue_number}</strong>
                <span>{queue.service_group_name}</span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="queue-board-empty">There are no students waiting.</p>
        )}
      </section>
    </section>
  );
}
