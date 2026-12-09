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
        className={`inline-flex h-9 whitespace-nowrap items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors disabled:cursor-wait disabled:opacity-70 ${
          vehiclePhotoDragOver
            ? 'border-yellow-500 bg-yellow-100 text-yellow-900'
            : 'border-yellow-300 bg-yellow-50 text-yellow-800 hover:bg-yellow-100'
        }`}
      >
        {loading ? <Loader2 size={15} className="animate-spin" /> : <Camera size={15} />}
        <span>{loading ? 'Розпізнаю…' : 'VIN з фото'}</span>
      </button>
    </>
  )
}
