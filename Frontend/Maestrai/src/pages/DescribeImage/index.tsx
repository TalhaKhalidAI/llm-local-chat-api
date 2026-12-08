import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AppShell } from '../../components/MaestraiBrand';
import { useDescribeImageMutation } from './query';
import type { ImageDescriptionApi } from './schema';

function DescribeImage() {
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [image, setImage] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [focusHint, setFocusHint] = useState('');
  const [saveToConversation, setSaveToConversation] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ description: ImageDescriptionApi; conversationId: string | null } | null>(null);
  const describeMutation = useDescribeImageMutation();

  useEffect(() => {
    if (previewUrl) return () => URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  const selectImage = (file?: File) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Choose an image file to continue.');
      return;
    }

    setImage(file);
    setPreviewUrl(URL.createObjectURL(file));
    setError('');
    setResult(null);
  };

  return (
    <AppShell variant="app" mobileTitle="Describe image">
      <div className="space-y-5">
        <div>
          <h1 className="text-2xl font-bold text-base-content">Describe image</h1>
          <p className="mt-1 text-sm text-base-content/60">
            Get a description of an image and extract visible text.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <section className="card space-y-4 rounded-2xl border border-base-300 bg-base-100 p-5">
            <h2 className="text-base font-bold text-base-content">Image</h2>

            <div
              role="button"
              tabIndex={0}
              aria-label="Drop an image here or choose an image"
              onClick={() => fileInputRef.current?.click()}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              onDragOver={(event) => {
                event.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(event) => {
                event.preventDefault();
                setIsDragging(false);
                selectImage(event.dataTransfer.files[0]);
              }}
              className={`flex min-h-64 cursor-pointer flex-col items-center justify-center overflow-hidden rounded-xl border-2 border-dashed p-4 text-center transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary ${
                isDragging
                  ? 'border-primary bg-secondary'
                  : 'border-base-300 bg-base-200 hover:border-primary/50'
              }`}
            >
              {previewUrl ? (
                <img
                  src={previewUrl}
                  alt={image?.name || 'Selected image preview'}
                  className="max-h-60 max-w-full rounded-lg object-contain"
                />
              ) : (
                <>
                  <span className="text-3xl text-primary" aria-hidden="true">+</span>
                  <span className="mt-2 font-semibold text-base-content">Drop an image here</span>
                  <span className="mt-1 text-xs text-base-content/60">PNG, JPEG, WEBP, or GIF</span>
                </>
              )}
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(event) => selectImage(event.target.files?.[0])}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="btn btn-sm w-full rounded-xl border-base-300 bg-base-100 font-medium"
            >
              Choose image
            </button>

            {image && (
              <div className="flex items-center justify-between gap-3 text-sm">
                <span className="truncate font-medium text-base-content">{image.name}</span>
                <button
                  type="button"
                  onClick={() => {
                    setImage(null);
                    setPreviewUrl(null);
                    setResult(null);
                  }}
                  className="btn btn-xs bg-base-100 border-base-300 rounded-lg"
                >
                  Remove
                </button>
              </div>
            )}

            {error && <p role="alert" className="text-sm text-error">{error}</p>}

            <label className="form-control block">
              <span className="label-text text-xs font-medium">Focus hint (optional)</span>
              <input
                type="text"
                value={focusHint}
                onChange={(event) => setFocusHint(event.target.value)}
                placeholder="What should the description focus on?"
                className="input input-bordered mt-1 w-full rounded-xl border-base-300 bg-base-100"
              />
            </label>

            <label className="flex cursor-pointer items-center gap-2 text-sm text-base-content">
              <input
                type="checkbox"
                checked={saveToConversation}
                onChange={(event) => setSaveToConversation(event.target.checked)}
                className="checkbox checkbox-sm checkbox-primary"
              />
              Save to conversation (optional)
            </label>

            <button
              type="button"
              disabled={!image || describeMutation.isPending}
              onClick={async () => {
                if (!image) return;
                setError('');
                setResult(null);
                try {
                  setResult(await describeMutation.mutateAsync({
                    image,
                    prompt: focusHint,
                    saveToConversation,
                  }));
                } catch (requestError) {
                  setError(requestError instanceof Error ? requestError.message : 'Could not describe this image.');
                }
              }}
              className="btn btn-primary w-full rounded-xl font-semibold"
            >
              {describeMutation.isPending ? 'Analyzing…' : 'Describe'}
            </button>
          </section>

          <section className="card space-y-4 rounded-2xl border border-base-300 bg-base-100 p-5">
            <h2 className="text-base font-bold text-base-content">Result</h2>

            {result && (
              <div role="status" className="alert border border-info/20 bg-info/10 text-sm text-base-content">
                Analysis completed in {result.description.metrics_ms.vision_ms} ms.
              </div>
            )}

            <div className="space-y-2">
              <h3 className="text-sm font-semibold text-base-content">Description</h3>
              <div className="min-h-24 rounded-xl border border-base-300 bg-base-200 p-3 text-sm text-base-content/50">
                {result?.description.vision_report.subjects_and_details || result?.description.vision_report.summary || 'No description yet.'}
              </div>
            </div>

            <div className="space-y-2">
              <h3 className="text-sm font-semibold text-base-content">Text found in the image</h3>
              <div className="min-h-20 whitespace-pre-wrap rounded-xl border border-base-300 bg-base-200 p-3 text-sm text-base-content/50">
                {result?.description.vision_report.visible_text || 'No text extracted.'}
              </div>
            </div>

            <p className="text-xs text-base-content/60">
              Indexed in memory for this session: {result?.description.session_id ?? '-'}
              {result?.conversationId && ` | Saved to conversation ${result.conversationId}`}
            </p>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={!result}
                onClick={async () => {
                  if (!result) return;
                  try {
                    await navigator.clipboard.writeText(result.description.vision_report.visible_text);
                  } catch (copyError) {
                    setError(copyError instanceof Error ? copyError.message : 'Could not copy extracted text.');
                  }
                }}
                className="btn btn-sm rounded-xl border-base-300 bg-base-100 font-medium"
              >
                Copy text
              </button>
              <button
                type="button"
                onClick={() => navigate(result?.conversationId ? `/chat?conversation_id=${result.conversationId}` : '/chat')}
                className="btn btn-sm rounded-xl border-base-300 bg-base-100 font-medium"
              >
                Use in chat
              </button>
            </div>
          </section>
        </div>
      </div>
    </AppShell>
  );
}

export default DescribeImage;
