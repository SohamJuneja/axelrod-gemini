function Placeholder({ id, title }: { id: string; title: string }) {
  return (
    <section className="placeholder-section" id={id}>
      <h2>{title}</h2>
    </section>
  );
}

export function LiveReplay() {
  return <Placeholder id="live-replay" title="The live match" />;
}

export function SameAnswer() {
  return <Placeholder id="same-answer" title="When they agree" />;
}

export function OwnAdvice() {
  return <Placeholder id="own-advice" title="Rules versus choices" />;
}

export function Evolution() {
  return <Placeholder id="evolution" title="What survives" />;
}

export function Strategies() {
  return <Placeholder id="strategies" title="The submitted strategies" />;
}

export function Methodology() {
  return <Placeholder id="methodology" title="How the experiment ran" />;
}
