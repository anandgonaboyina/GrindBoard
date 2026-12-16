import mongoose, { Schema, type Document } from 'mongoose';

export interface INoteDoc extends Document {
  userId: string;
  noteId: string;
  title: string;
  content: Record<string, string>; // dateKey -> markdown/html content
  isPinnedSync: boolean;
  sizeBytes: number;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
}

const NoteDocSchema = new Schema<INoteDoc>(
  {
    userId: { type: String, required: true },
    noteId: { type: String, required: true },
    title: { type: String, default: 'Untitled Note' },
    content: { type: Schema.Types.Mixed, default: {} },
    isPinnedSync: { type: Boolean, default: true },
    sizeBytes: { type: Number, default: 0 },
    sortOrder: { type: Number, default: 0 },
  },
  {
    timestamps: true,
    collection: 'NoteDocs',
  },
);

NoteDocSchema.index({ userId: 1, updatedAt: -1 });
NoteDocSchema.index({ userId: 1, noteId: 1 }, { unique: true });

export default mongoose.models.NoteDoc ||
  mongoose.model<INoteDoc>('NoteDoc', NoteDocSchema, 'NoteDocs');
