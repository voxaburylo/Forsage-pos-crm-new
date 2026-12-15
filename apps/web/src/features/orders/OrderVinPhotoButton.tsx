import { useRef, useState } from 'react'
import { Camera, Loader2 } from 'lucide-react'
import { toast } from '@/components/ui/Toast'

export function OrderVinPhotoButton({ loading, onPhoto }: { loading: boolean; onPhoto: (file: File) => Promise<void> }) {
  const vehiclePhotoInputRef = useRef<HTMLInputElement>(null)
  const [vehiclePhotoDragOver, setVehiclePhotoDragOver] = useState(false)

  return (
    <>
      <input
        ref={vehiclePhotoInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        capture="environment"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) void onPhoto(file)
          event.target.value = ''
        }}
      />
      <button
        type="button"
        disabled={loading}
        aria-busy={loading}
        aria-label="Створити замовлення з фото VIN або техпаспорта"
        title="Розпізнати VIN з фото або техпаспорта · файл, перетягування або Ctrl+V"
        onClick={() => vehiclePhotoInputRef.current?.click()}
        onDragEnter={(event) => { event.preventDefault(); setVehiclePhotoDragOver(true) }}
        onDragOver={(event) => { event.preventDefault(); setVehiclePhotoDragOver(true) }}
        onDragLeave={() => setVehiclePhotoDragOver(false)}
        onDrop={(event) => {
          event.preventDefault()
          setVehiclePhotoDragOver(false)
          const file = Array.from(event.dataTransfer.files).find((item) => item.type.startsWith('image/'))
          if (file) void onPhoto(file)
          else toast.error('Перетягніть фото VIN або техпаспорта')
        }}
        className={`inline-flex h-11 min-w-11 justify-center md:h-9 whitespace-nowrap items-center gap-1.5 rounded-lg border px-2.5 text-sm font-medium transition-colors disabled:cursor-wait disabled:opacity-70 ${
          vehiclePhotoDragOver
            ? 'border-slate-400 bg-slate-100 text-slate-900'
            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
        }`}
      >
        {loading ? <Loader2 size={15} className="animate-spin" /> : <Camera size={15} />}
        <span className="hidden sm:inline">{loading ? 'Розпізнаю…' : 'VIN з фото'}</span>
        <span className="max-[420px]:sr-only sm:hidden">VIN</span>
      </button>
    </>
  )
}
