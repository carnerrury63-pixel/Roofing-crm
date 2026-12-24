import { DOOR_STATUS, type DoorStatus } from "@reroof/workflow";

/**
 * Pictures for the map, drawn when first needed. Names: "home:104" (not visited), "pin:interested:104",
 * "many:12" (a group), "area:Oak Ridge" (a territory's name).
 */
export function drawPin(name: string): ImageData | null {
  const [kind, a = "", b = ""] = name.split(":");
  const canvas = document.createElement("canvas");
  const c = canvas.getContext("2d", { willReadFrequently: true });
  if (!c) return null;
  const font = (size: number) => `700 ${size}px Inter, system-ui, sans-serif`;
  const label = (kind === "pin" ? b : name.slice(name.indexOf(":") + 1)).slice(0, 40);
  const size = kind === "area" ? 26 : 22;
  c.font = font(size);
  const wide = label ? Math.ceil(c.measureText(label).width) : 0;
  const pill = (x: number, y: number, w: number, h: number, fill: string, line: string) => {
    c.beginPath();
    c.roundRect(x, y, w, h, h / 2);
    c.fillStyle = fill;
    c.fill();
    c.lineWidth = 3;
    c.strokeStyle = line;
    c.stroke();
  };
  const write = (s: string, x: number, y: number, color: string, px = size) => {
    c.font = font(px);
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillStyle = color;
    c.fillText(s, x, y);
  };
  if (kind === "home" || kind === "area") {
    const [w, h] = [Math.max(36, wide + 24) + 4, size + 18];
    canvas.width = w;
    canvas.height = h;
    pill(2, 2, w - 4, h - 4, kind === "home" ? DOOR_STATUS.untouched.color : "#0b1426", "#ffffff");
    write(label, w / 2, h / 2 + 1, "#ffffff");
  } else if (kind === "many") {
    canvas.width = canvas.height = 72;
    pill(3, 3, 66, 66, "#14233b", "#ffffff");
    write(label, 36, 37, "#ffffff", 24);
  } else if (kind === "pin" && Object.hasOwn(DOOR_STATUS, a)) {
    const s = DOOR_STATUS[a as DoorStatus];
    const w = Math.max(60, label ? wide + 24 : 0) + 4;
    canvas.width = w;
    canvas.height = label ? 98 : 60;
    if (label) {
      pill(2, 58, w - 4, 36, "#ffffff", s.color);
      write(label, w / 2, 77, "#0f172a");
    }
    pill(w / 2 - 28, 3, 56, 56, s.color, "#ffffff");
    if (a === "do_not_knock") {
      c.beginPath();
      c.arc(w / 2, 31, 15, 0, 7);
      c.moveTo(w / 2 - 10, 21);
      c.lineTo(w / 2 + 10, 41);
      c.lineWidth = 5;
      c.strokeStyle = "#ffffff";
      c.stroke();
    } else write(s.mark, w / 2, 33, s.ink, 32);
  } else return null;
  return c.getImageData(0, 0, canvas.width, canvas.height);
}
