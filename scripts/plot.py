"""Графіки для README з docs/results/results.json (після node scripts/run-offline.js)."""
import json, os
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

root = os.path.join(os.path.dirname(__file__), "..", "docs", "results")
D = json.load(open(os.path.join(root, "results.json")))
S, M, C = D["series"], D["marks"], D["compare"]
t = [s["t"] for s in S]
col = ["#0072B2", "#D55E00", "#009E73", "#CC79A7", "#E69F00"]
plt.rcParams.update({"font.size": 10, "axes.spines.top": False, "axes.spines.right": False, "axes.grid": True, "grid.alpha": 0.25})
def mk(ax):
    for k, txt in (("cold", "холодний фронт"), ("fault", "збій датчика"), ("drift", "дрейф кімнати")):
        ax.axvline(M[k], color="#888", ls="--", lw=1); ax.text(M[k] + 0.01, ax.get_ylim()[1], txt, rotation=90, va="top", fontsize=8, color="#555")
def sv(f, name): f.tight_layout(); f.savefig(os.path.join(root, name), dpi=130); plt.close(f)
nn = lambda k: [s[k] if s[k] is not None else float("nan") for s in S]

f, ax = plt.subplots(2, 1, figsize=(11, 6.4), sharex=True, gridspec_kw={"height_ratios": [3, 1.3]})
ax[0].plot(t, nn("sp"), color="black", lw=1.2, label="уставка")
ax[0].plot(t, nn("truthB"), color=col[1], lw=1.2, label="реактивний ПІ")
ax[0].plot(t, nn("truthA"), color=col[0], lw=1.8, label="предиктивний MPC")
ax[0].set_ylabel("°C"); ax[0].legend(ncol=3, loc="lower right"); ax[0].set_title("Температура: предиктивне керування проти реактивного ПІ")
ax[1].plot(t, [u * 100 for u in nn("u")], color=col[0], lw=1.2, label="MPC"); ax[1].plot(t, [u * 100 for u in nn("uB")], color=col[1], lw=1, label="ПІ")
ax[1].set_ylabel("потужність, %"); ax[1].set_xlabel("доба"); ax[1].legend(ncol=2); mk(ax[0]); sv(f, "01_control.png")

f, ax = plt.subplots(2, 1, figsize=(11, 6.4), sharex=True)
ax[0].plot(t, nn("raw"), color="#bbb", lw=0.8, label="сирий датчик"); ax[0].plot(t, nn("clean"), color=col[2], lw=1.3, label="після очищення")
ax[0].plot(t, nn("truthA"), color="black", lw=0.8, ls=":", label="істина"); ax[0].set_ylim(5, 30); ax[0].legend(ncol=3); ax[0].set_ylabel("°C"); ax[0].set_title("Попередня обробка: викиди, пропуски, залипання"); mk(ax[0])
ax[1].plot(t, nn("k"), color=col[4]); ax[1].set_ylabel("адаптивний поріг k"); ax[1].set_xlabel("доба"); sv(f, "02_preprocessing.png")

f, ax = plt.subplots(2, 1, figsize=(11, 6.4), sharex=True)
ax[0].plot(t, nn("clean"), color="#bbb", lw=1, label="виміряна T"); ax[0].plot(t, nn("f6"), color=col[3], lw=1.3, label="прогноз на 1 год (зроблений 6 кроків тому)")
ax[0].legend(); ax[0].set_ylabel("°C"); ax[0].set_title("ML-модель: прогноз і похибка"); mk(ax[0])
ax[1].plot(t, nn("res"), color=col[0], lw=0.9); ax[1].axhline(0, color="black", lw=0.6); ax[1].set_ylabel("похибка кроку, °C"); ax[1].set_xlabel("доба"); sv(f, "03_model.png")

f, ax = plt.subplots(3, 1, figsize=(11, 7.4), sharex=True)
ax[0].plot(t, nn("lam"), color=col[0]); ax[0].set_ylabel("коеф. забування λ_f"); ax[0].set_title("Самонастроювання")
ax[1].plot(t, nn("w"), color=col[1]); ax[1].set_ylabel("вага енергії λ")
ax[2].plot(t, nn("mae"), color=col[2]); ax[2].set_ylabel("MAE моделі, °C"); ax[2].set_xlabel("доба")
for a in ax: mk(a)
sv(f, "04_selftuning.png")

f, ax = plt.subplots(1, 2, figsize=(9, 3.8))
ax[0].bar(["ПІ", "MPC"], [C["rmseB"], C["rmseA"]], color=[col[1], col[0]]); ax[0].set_title("RMSE комфорту, °C (менше — краще)")
ax[1].bar(["ПІ", "MPC"], [C["kwhB"], C["kwhA"]], color=[col[1], col[0]]); ax[1].set_title("Енергія, кВт·год (майже однакова)")
sv(f, "05_summary.png"); print("ok")
