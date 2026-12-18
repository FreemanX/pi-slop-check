export default function Button({ label, onClick, disabled }) {
  const cls = disabled ? "btn off" : "btn";
  return (
    <button className={cls} onClick={disabled ? undefined : onClick}>
      {label || "OK"}
    </button>
  );
}
const Wrapped = (props) => <Button {...props} />;
