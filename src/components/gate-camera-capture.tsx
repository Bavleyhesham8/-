"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import NextImage from "next/image";
import { useRouter } from "next/navigation";

type CapturedPhoto = {
  blob: Blob;
  dataUrl: string;
  capturedAt: string;
};

type UploadedPhoto = {
  id: string;
  dataUrl: string;
  capturedAt: string;
};

const timeFormatter = new Intl.DateTimeFormat("ar-EG", {
  timeStyle: "short",
  timeZone: "Africa/Cairo",
});

function cameraErrorMessage(error: unknown) {
  if (error instanceof DOMException || (error instanceof Error && "name" in error)) {
    const name = (error as { name?: string }).name;
    if (name === "NotAllowedError" || name === "SecurityError") {
      return "تم رفض إذن استخدام الكاميرا. اسمح للمتصفح باستخدام الكاميرا من إعدادات الموقع ثم حاول مرة أخرى.";
    }
    if (name === "NotFoundError" || name === "DevicesNotFoundError") {
      return "لم يتم العثور على كاميرا في هذا الجهاز. يمكنك اختيار صورة من الجهاز بدلًا من الكاميرا.";
    }
    if (name === "NotReadableError" || name === "TrackStartError") {
      return "الكاميرا مشغولة بتطبيق آخر. أغلق التطبيق الآخر ثم أعد المحاولة.";
    }
  }
  return "تعذر تشغيل الكاميرا. تأكد من فتح الصفحة عبر اتصال آمن HTTPS ومن السماح باستخدام الكاميرا.";
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const image = new window.Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("INVALID_IMAGE"));
      image.src = String(reader.result);
    };
    reader.onerror = () => reject(new Error("READ_FAILED"));
    reader.readAsDataURL(file);
  });
}

async function compressSelectedFile(file: File): Promise<CapturedPhoto> {
  const image = await loadImage(file);
  const maxDim = 1600;
  const scale = Math.min(1, maxDim / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("CANVAS_UNAVAILABLE");
  context.drawImage(image, 0, 0, width, height);
  const dataUrl = canvas.toDataURL("image/jpeg", 0.86);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", 0.86),
  );
  if (!blob) throw new Error("CANVAS_UNAVAILABLE");
  return { blob, dataUrl, capturedAt: new Date().toISOString() };
}

export default function GateCameraCapture({ userName }: { userName: string }) {
  const router = useRouter();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [cameraState, setCameraState] = useState<
    "starting" | "ready" | "error"
  >("starting");
  const [cameraError, setCameraError] = useState("");
  const [facingMode, setFacingMode] = useState<"environment" | "user">(
    "environment",
  );
  const [cameraAttempt, setCameraAttempt] = useState(0);
  const [captured, setCaptured] = useState<CapturedPhoto | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [message, setMessage] = useState("");
  const [uploaded, setUploaded] = useState<UploadedPhoto[]>([]);

  useEffect(() => {
    let cancelled = false;

    function stopStream() {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      if (videoRef.current) videoRef.current.srcObject = null;
    }

    async function startCamera() {
      setCameraError("");
      setCameraState("starting");
      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices?.getUserMedia
      ) {
        setCameraState("error");
        setCameraError(
          "المتصفح لا يدعم فتح الكاميرا مباشرة. افتح الصفحة عبر HTTPS أو استخدم زر اختيار صورة من الجهاز.",
        );
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1600 },
            height: { ideal: 1200 },
          },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        if (!cancelled) setCameraState("ready");
      } catch (error) {
        if (cancelled) return;
        setCameraState("error");
        setCameraError(cameraErrorMessage(error));
      }
    }

    void startCamera();
    return () => {
      cancelled = true;
      stopStream();
    };
  }, [facingMode, cameraAttempt]);

  function captureFrame() {
    const video = videoRef.current;
    if (!video || cameraState !== "ready") return;
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (!width || !height) {
      setUploadError("الكاميرا لم تجهز بعد. انتظر لحظة ثم حاول مرة أخرى.");
      return;
    }
    const maxDim = 1600;
    const scale = Math.min(1, maxDim / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const context = canvas.getContext("2d");
    if (!context) {
      setUploadError("تعذر تجهيز الصورة. حاول مرة أخرى.");
      return;
    }
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const capturedAt = new Date().toISOString();
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          setUploadError("تعذر تجهيز الصورة. حاول مرة أخرى.");
          return;
        }
        setCaptured({
          blob,
          dataUrl: canvas.toDataURL("image/jpeg", 0.86),
          capturedAt,
        });
        setUploadError("");
        setMessage("");
      },
      "image/jpeg",
      0.86,
    );
  }

  async function handleFileSelect(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setUploadError("");
    setMessage("");
    try {
      const result = await compressSelectedFile(file);
      setCaptured(result);
    } catch {
      setUploadError("تعذر قراءة الصورة المختارة. اختر صورة JPG أو PNG أخرى.");
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function uploadCaptured() {
    if (!captured || uploading) return;
    setUploading(true);
    setUploadError("");
    setMessage("");
    try {
      const formData = new FormData();
      formData.append(
        "photo",
        new File([captured.blob], `gate-${Date.now()}.jpg`, {
          type: "image/jpeg",
        }),
      );
      formData.append("capturedAt", captured.capturedAt);
      const response = await fetch("/api/gate-photos", {
        method: "POST",
        body: formData,
        cache: "no-store",
      });
      if (response.status === 401) {
        router.replace("/sign-in?next=%2Fgate-camera");
        return;
      }
      let payload: {
        ok?: boolean;
        photo?: { id: string };
        error?: string;
      } | null = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      if (!response.ok || !payload?.ok || !payload.photo?.id) {
        setUploadError(payload?.error ?? "تعذر إرسال الصورة للبوابة. حاول مرة أخرى.");
        return;
      }
      const localPreview = captured.dataUrl;
      setUploaded((current) =>
        [
          {
            id: payload!.photo!.id,
            dataUrl: localPreview,
            capturedAt: captured.capturedAt,
          },
          ...current,
        ].slice(0, 12),
      );
      setCaptured(null);
      setMessage("تم إرسال الصورة. ستظهر الآن على شاشة البوابة.");
    } catch {
      setUploadError("تعذر الاتصال بالخادم. تحقق من الإنترنت وحاول مرة أخرى.");
    } finally {
      setUploading(false);
    }
  }

  function retake() {
    setCaptured(null);
    setUploadError("");
    setMessage("");
  }

  return (
    <main
      dir="rtl"
      className="min-h-screen bg-[#071510] px-4 py-5 text-slate-900"
    >
      <div className="mx-auto max-w-md space-y-4">
        <header className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/5 p-4 text-white">
          <span className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white p-1">
            <NextImage
              src="/david-lyre-logo-v2.svg"
              alt="شعار مركز قيثارة داود"
              width={48}
              height={48}
              priority
              style={{ width: 48, height: 48 }}
            />
          </span>
          <div className="min-w-0">
            <h1 className="text-lg font-black">كاميرا بوابة الدخول</h1>
            <p className="mt-0.5 truncate text-xs text-emerald-100/80">
              مرحبًا {userName} — التقط صورة أو أكثر ثم أرسلها للبوابة.
            </p>
          </div>
        </header>

        <section className="overflow-hidden rounded-2xl bg-white shadow-2xl">
          <div className="relative aspect-[4/3] w-full bg-slate-950">
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              className={`h-full w-full object-cover ${
                cameraState === "ready" ? "block" : "hidden"
              } ${captured ? "opacity-0" : ""}`}
              style={{
                transform: facingMode === "user" ? "scaleX(-1)" : undefined,
              }}
            />
            {captured && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={captured.dataUrl}
                alt="معاينة الصورة الملتقطة"
                className="absolute inset-0 h-full w-full bg-slate-950 object-contain"
              />
            )}

            {!captured && cameraState === "starting" && (
              <div className="absolute inset-0 flex items-center justify-center bg-slate-950/80 px-6 text-center text-sm font-bold text-white">
                جارٍ تشغيل الكاميرا...
              </div>
            )}

            {!captured && cameraState === "ready" && (
              <button
                type="button"
                onClick={() =>
                  setFacingMode((current) =>
                    current === "environment" ? "user" : "environment",
                  )
                }
                className="absolute left-3 top-3 rounded-full border border-white/30 bg-black/45 px-3 py-1.5 text-xs font-bold text-white backdrop-blur"
              >
                تبديل الكاميرا
              </button>
            )}
          </div>

          <div className="space-y-3 p-4">
            {!captured && cameraState === "error" && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-semibold leading-6 text-rose-800">
                {cameraError}
              </div>
            )}

            {captured && (
              <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-900">
                راجع الصورة: إن كانت واضحة أرسلها للبوابة، أو أعد التقاطها.
              </p>
            )}

            {message && (
              <p
                role="status"
                className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-bold text-emerald-900"
              >
                {message}
              </p>
            )}
            {uploadError && (
              <p
                role="alert"
                className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-800"
              >
                {uploadError}
              </p>
            )}

            {captured ? (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void uploadCaptured()}
                  disabled={uploading}
                  className="min-h-12 rounded-xl bg-teal-700 px-4 py-3 text-sm font-black text-white shadow-sm transition hover:bg-teal-800 disabled:cursor-not-allowed disabled:bg-slate-300"
                >
                  {uploading ? "جارٍ الإرسال..." : "إرسال الصورة للبوابة"}
                </button>
                <button
                  type="button"
                  onClick={retake}
                  disabled={uploading}
                  className="min-h-12 rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-bold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
                >
                  إعادة التقاط
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={captureFrame}
                  disabled={cameraState !== "ready"}
                  className="min-h-14 w-full rounded-xl bg-amber-500 px-4 py-3 text-base font-black text-slate-950 shadow-sm transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500"
                >
                  التقاط صورة
                </button>
                <div className="flex gap-2">
                  {cameraState === "error" && (
                    <button
                      type="button"
                      onClick={() => setCameraAttempt((value) => value + 1)}
                      className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold text-slate-700"
                    >
                      إعادة تشغيل الكاميرا
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold text-slate-700"
                  >
                    اختيار صورة من الجهاز
                  </button>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={(event) => void handleFileSelect(event)}
                />
              </div>
            )}

            <p className="text-center text-xs leading-5 text-slate-500">
              لا تكتب بيانات الشخص على الموبايل؛ الكمبيوتر هو الذي يسجل البيانات
              ويربط الصور بالزيارة. يمكنك تصوير عدة أشخاص وراء بعضهم.
            </p>
          </div>
        </section>

        {uploaded.length > 0 && (
          <section className="rounded-2xl border border-white/10 bg-white/5 p-4 text-white">
            <h2 className="text-sm font-black">
              صور أُرسلت من هذا الجهاز ({uploaded.length.toLocaleString("ar-EG")})
            </h2>
            <div className="mt-3 grid grid-cols-3 gap-2">
              {uploaded.map((photo) => (
                <div
                  key={photo.id}
                  className="overflow-hidden rounded-xl border border-emerald-300/30 bg-black/30"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={photo.dataUrl}
                    alt="صورة مرسلة للبوابة"
                    className="aspect-square w-full object-cover"
                  />
                  <p className="px-1.5 py-1 text-center text-[10px] font-bold text-emerald-100">
                    {timeFormatter.format(new Date(photo.capturedAt))}
                  </p>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
