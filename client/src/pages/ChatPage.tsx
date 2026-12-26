import React from 'react';
import { MessageSquare, Send } from 'lucide-react';
import type { ChatMessage, User } from '../types';

interface ChatPageProps {
  chat: ChatMessage[];
  chatInput: string;
  chatBusy: boolean;
  chatFeedback: string | null;
  user: User | null;
  onChatInputChange: (val: string) => void;
  onSendChat: (e: React.FormEvent) => void;
}

export function ChatPage({
  chat,
  chatInput,
  chatBusy,
  chatFeedback,
  user,
  onChatInputChange,
  onSendChat,
}: ChatPageProps) {
  return (
    <section className="card narrow-page" aria-label="Fan Chat">
      <h2 className="card-title">
        <span>
          <MessageSquare size={16} color="#0284c7" /> Live Fan Chat
        </span>
        <span className="muted-meta">Max 5 msgs / 10s</span>
      </h2>

      <div className="chat-list chat-list-tall">
        {chat.length === 0 ? (
          <p className="empty-text">No messages yet. Start cheering for your team!</p>
        ) : (
          chat.map((m) => (
            <div key={m.id} className="chat-msg">
              <strong style={{ color: 'var(--brand-dark)' }}>{m.userName}</strong>{' '}
              <span>{m.text}</span>
            </div>
          ))
        )}
      </div>

      {chatFeedback && (
        <div style={{ fontSize: '0.82rem', color: '#dc2626', fontWeight: 600 }}>
          {chatFeedback}
        </div>
      )}

      <form className="input-row" onSubmit={onSendChat}>
        <input
          className="input"
          value={chatInput}
          onChange={(e) => onChatInputChange(e.target.value)}
          placeholder={user ? 'Write a message...' : 'Sign in to join the chat'}
          aria-label="Chat message"
        />
        <button
          type="submit"
          className="btn btn-primary"
          disabled={chatBusy}
          aria-label="Send chat"
        >
          <Send size={15} /> Send
        </button>
      </form>
    </section>
  );
}
