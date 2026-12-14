// Package providers holds shared transport configuration for upstream model
// protocol adapters (openai, anthropic, gemini).
package providers

import (
	"net/http"
	"sync"
	"time"
)

const (
	// ChatHeaderTimeout bounds how long a streaming chat endpoint may take to
	// send response headers. There is deliberately no overall body timeout: a
	// long answer is bounded by the run's context.
	ChatHeaderTimeout = 60 * time.Second
	// TranscriptionHeaderTimeout bounds waiting for response headers from a
	// speech-to-text endpoint, which decodes the full recording before replying.
	TranscriptionHeaderTimeout = 3 * time.Minute
	// ImageHeaderTimeout bounds waiting for response headers from an image
	// generation endpoint, which produces the whole picture before replying.
	ImageHeaderTimeout = 5 * time.Minute

	maxIdleConns        = 200
	maxIdleConnsPerHost = 32
)

var (
	chatOnce          sync.Once
	chatClient        *http.Client
	transcriptionOnce sync.Once
	transcriptionHTTP *http.Client
	imageOnce         sync.Once
	imageHTTP         *http.Client
)

func pooledClient(headerTimeout time.Duration) *http.Client {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.ResponseHeaderTimeout = headerTimeout
	transport.MaxIdleConns = maxIdleConns
	transport.MaxIdleConnsPerHost = maxIdleConnsPerHost
	return &http.Client{Transport: transport}
}

// ChatHTTPClient returns the process-wide pooled HTTP client for chat streams
// (60s response header timeout), reusing TCP/TLS/HTTP2 connections across turns.
func ChatHTTPClient() *http.Client {
	chatOnce.Do(func() { chatClient = pooledClient(ChatHeaderTimeout) })
	return chatClient
}

// TranscriptionHTTPClient returns the process-wide pooled HTTP client for
// audio transcription calls (3m response header timeout).
func TranscriptionHTTPClient() *http.Client {
	transcriptionOnce.Do(func() { transcriptionHTTP = pooledClient(TranscriptionHeaderTimeout) })
	return transcriptionHTTP
}

// ImageHTTPClient returns the process-wide pooled HTTP client for image
// generation calls (5m response header timeout).
func ImageHTTPClient() *http.Client {
	imageOnce.Do(func() { imageHTTP = pooledClient(ImageHeaderTimeout) })
	return imageHTTP
}
